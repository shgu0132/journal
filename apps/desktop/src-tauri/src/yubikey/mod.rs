//! YubiKey bridge exposed to the UI as Tauri commands. Only raw challenge
//! and response bytes cross this boundary; all key derivation happens in
//! the TypeScript vault package.

#[cfg(not(windows))]
mod ctap;
pub mod fido2;
pub mod otp;

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Mutex, OnceLock, mpsc};

use serde::Serialize;
use tauri::WebviewWindow;

#[derive(Debug, thiserror::Error)]
pub enum YubiKeyError {
    #[error("No YubiKey found. Plug it in and try again.")]
    NotFound,
    #[error("Slot 2 of this YubiKey isn't set up for challenge-response. Run: ykman otp chalresp --generate 2")]
    SlotNotConfigured,
    #[error("The YubiKey didn't answer in time. Touch it when it blinks.")]
    Timeout,
    #[error("Cancelled.")]
    Cancelled,
    #[error("{0}")]
    #[cfg_attr(windows, allow(dead_code))]
    Pin(String),
    #[error("{0}")]
    Unsupported(String),
    #[error("Invalid request: {0}")]
    Invalid(String),
    #[error("YubiKey protocol error: {0}")]
    Protocol(String),
    #[error("{0}")]
    Platform(String),
    #[error("USB error: {0}")]
    Hid(#[from] hidapi::HidError),
}

/// Sent to the UI as `{ kind, message }` so it can react to e.g. "cancelled".
impl Serialize for YubiKeyError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let kind = match self {
            Self::NotFound => "not-found",
            Self::SlotNotConfigured => "slot-not-configured",
            Self::Timeout => "timeout",
            Self::Cancelled => "cancelled",
            Self::Pin(_) => "pin",
            Self::Unsupported(_) => "unsupported",
            Self::Invalid(_) => "invalid",
            Self::Protocol(_) | Self::Hid(_) => "protocol",
            Self::Platform(_) => "platform",
        };
        let mut st = s.serialize_struct("YubiKeyError", 2)?;
        st.serialize_field("kind", kind)?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    otp_present: bool,
    fido2_supported: bool,
    /// No system dialog asks for the key's PIN here, so the app has to.
    fido2_pin_in_app: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fido2Answer {
    response: Vec<u8>,
    credential_id: Vec<u8>,
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, YubiKeyError> + Send + 'static,
) -> Result<T, YubiKeyError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| YubiKeyError::Platform(e.to_string()))?
}

type Job = Box<dyn FnOnce() + Send>;

/// Run `f` on the one thread that does all USB work, and wait for it.
///
/// On macOS, hidapi stays tied to the run loop of the thread that first used
/// it. Once that thread ends, the next call crashes the app, so USB calls
/// can't go on the async runtime's pool, whose idle threads come and go.
fn on_usb_thread<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, YubiKeyError> + Send + 'static,
) -> Result<T, YubiKeyError> {
    static JOBS: OnceLock<Mutex<mpsc::Sender<Job>>> = OnceLock::new();
    let jobs = JOBS.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("yubikey-usb".into())
            .spawn(move || {
                for job in rx {
                    // A panic fails that one request; the thread must live on.
                    let _ = catch_unwind(AssertUnwindSafe(job));
                }
            })
            .expect("couldn't start the USB thread");
        Mutex::new(tx)
    });
    let gone = || YubiKeyError::Platform("The YubiKey request failed unexpectedly.".into());
    let (tx, rx) = mpsc::channel();
    let job: Job = Box::new(move || {
        let _ = tx.send(f());
    });
    jobs.lock().map_err(|_| gone())?.send(job).map_err(|_| gone())?;
    rx.recv().map_err(|_| gone())?
}

/// `on_usb_thread` without blocking the async runtime.
async fn usb<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, YubiKeyError> + Send + 'static,
) -> Result<T, YubiKeyError> {
    blocking(move || on_usb_thread(f)).await
}

#[cfg(windows)]
fn hwnd_of(window: &WebviewWindow) -> Result<isize, YubiKeyError> {
    window
        .hwnd()
        .map(|h| h.0 as isize)
        .map_err(|e| YubiKeyError::Platform(e.to_string()))
}

#[tauri::command]
pub async fn yubikey_status() -> Status {
    let otp_present = usb(|| Ok(otp::is_present())).await.unwrap_or(false);
    Status { otp_present, fido2_supported: true, fido2_pin_in_app: !cfg!(windows) }
}

#[tauri::command]
pub async fn yubikey_otp_respond(challenge: Vec<u8>) -> Result<Vec<u8>, YubiKeyError> {
    usb(move || otp::challenge_response(&challenge)).await
}

#[tauri::command]
pub async fn yubikey_fido2_enroll(
    window: WebviewWindow,
    label: String,
    pin: Option<String>,
) -> Result<Vec<u8>, YubiKeyError> {
    #[cfg(windows)]
    {
        let _ = pin; // Windows asks for it
        let hwnd = hwnd_of(&window)?;
        blocking(move || fido2::enroll(windows::Win32::Foundation::HWND(hwnd as *mut _), &label)).await
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        let pin = zeroize::Zeroizing::new(pin.unwrap_or_default());
        usb(move || fido2::enroll(&pin, &label)).await
    }
}

#[tauri::command]
pub async fn yubikey_fido2_respond(
    window: WebviewWindow,
    challenge: Vec<u8>,
    credential_ids: Vec<Vec<u8>>,
    pin: Option<String>,
) -> Result<Fido2Answer, YubiKeyError> {
    #[cfg(windows)]
    {
        let _ = pin; // Windows asks for it
        let hwnd = hwnd_of(&window)?;
        let (response, credential_id) = blocking(move || {
            fido2::hmac_secret(windows::Win32::Foundation::HWND(hwnd as *mut _), &challenge, &credential_ids)
        })
        .await?;
        Ok(Fido2Answer { response, credential_id })
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        let pin = zeroize::Zeroizing::new(pin.unwrap_or_default());
        let (response, credential_id) =
            usb(move || fido2::hmac_secret(&pin, &challenge, &credential_ids)).await?;
        Ok(Fido2Answer { response, credential_id })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usb_work_shares_one_lasting_thread() {
        let id = || on_usb_thread(|| Ok(std::thread::current().id())).unwrap();
        let first = std::thread::spawn(id).join().unwrap();
        assert!(on_usb_thread::<()>(|| panic!("a failed request")).is_err());
        assert_eq!(std::thread::spawn(id).join().unwrap(), first);
    }

    /// Listing devices from threads that end in between used to crash on macOS.
    #[test]
    fn listing_keys_survives_callers_that_end() {
        for _ in 0..20 {
            std::thread::spawn(|| on_usb_thread(|| Ok(otp::is_present())).unwrap()).join().unwrap();
        }
    }
}
