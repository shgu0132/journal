//! YubiKey bridge exposed to the UI as Tauri commands. Only raw challenge
//! and response bytes cross this boundary; all key derivation happens in
//! the TypeScript vault package.

pub mod fido2;
pub mod otp;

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

#[cfg(windows)]
fn hwnd_of(window: &WebviewWindow) -> Result<isize, YubiKeyError> {
    window
        .hwnd()
        .map(|h| h.0 as isize)
        .map_err(|e| YubiKeyError::Platform(e.to_string()))
}

#[tauri::command]
pub async fn yubikey_status() -> Status {
    let otp_present = blocking(|| Ok(otp::is_present())).await.unwrap_or(false);
    Status { otp_present, fido2_supported: cfg!(windows) }
}

#[tauri::command]
pub async fn yubikey_otp_respond(challenge: Vec<u8>) -> Result<Vec<u8>, YubiKeyError> {
    blocking(move || otp::challenge_response(&challenge)).await
}

#[tauri::command]
pub async fn yubikey_fido2_enroll(window: WebviewWindow, label: String) -> Result<Vec<u8>, YubiKeyError> {
    #[cfg(windows)]
    {
        let hwnd = hwnd_of(&window)?;
        blocking(move || fido2::enroll(windows::Win32::Foundation::HWND(hwnd as *mut _), &label)).await
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        fido2::enroll((), &label)
    }
}

#[tauri::command]
pub async fn yubikey_fido2_respond(
    window: WebviewWindow,
    challenge: Vec<u8>,
    credential_ids: Vec<Vec<u8>>,
) -> Result<Fido2Answer, YubiKeyError> {
    #[cfg(windows)]
    {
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
        let (response, credential_id) = fido2::hmac_secret((), &challenge, &credential_ids)?;
        Ok(Fido2Answer { response, credential_id })
    }
}
