//! YubiKey OTP-slot HMAC-SHA1 challenge-response over HID feature reports.
//!
//! Implements the small framing protocol used by ykpersonalize/ykman
//! (Yubico's `ykcore`), so it works on Windows, macOS and Linux without
//! admin rights or a libusb driver. Configure a key once with:
//!   ykman otp chalresp --generate 2

use std::thread::sleep;
use std::time::{Duration, Instant};

use hidapi::{HidApi, HidDevice};

use super::YubiKeyError;

const YUBICO_VID: u16 = 0x1050;
const REPORT_SIZE: usize = 8;
const SLOT_DATA_SIZE: usize = 64;
const FRAME_SIZE: usize = SLOT_DATA_SIZE + 1 + 2 + 3; // payload, slot, crc, filler

const SLOT_WRITE_FLAG: u8 = 0x80;
const RESP_PENDING_FLAG: u8 = 0x40;
const RESP_TIMEOUT_WAIT_FLAG: u8 = 0x20;
const SEQUENCE_MASK: u8 = 0x1f;
const DUMMY_REPORT_WRITE: u8 = 0x8f;

const SLOT_CHAL_HMAC2: u8 = 0x38;
const CONFIG2_VALID: u8 = 0x02;

const HMAC_RESPONSE_SIZE: usize = 20;
const CRC_OK_RESIDUAL: u16 = 0xf0b8;

/// ISO 13239 CRC-16 as used by YubiKey frames.
pub fn crc16(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xffff;
    for &b in data {
        crc ^= b as u16;
        for _ in 0..8 {
            let lsb = crc & 1;
            crc >>= 1;
            if lsb != 0 {
                crc ^= 0x8408;
            }
        }
    }
    crc
}

/// Pad a short challenge to 64 bytes so that keys configured with the
/// (default) "variable length" flag see exactly `challenge`.
pub fn pad_challenge(challenge: &[u8]) -> Result<[u8; SLOT_DATA_SIZE], YubiKeyError> {
    if challenge.is_empty() || challenge.len() >= SLOT_DATA_SIZE {
        return Err(YubiKeyError::Invalid("challenge must be 1..63 bytes".into()));
    }
    let last = *challenge.last().unwrap();
    let pad = if last == 0 { 1 } else { 0 };
    let mut out = [pad; SLOT_DATA_SIZE];
    out[..challenge.len()].copy_from_slice(challenge);
    Ok(out)
}

/// Split a command into the 8-byte feature reports the key expects.
/// All-zero reports in the middle are skipped, as in ykcore.
pub fn frame_reports(slot: u8, payload: &[u8; SLOT_DATA_SIZE]) -> Vec<[u8; REPORT_SIZE]> {
    let mut frame = [0u8; FRAME_SIZE];
    frame[..SLOT_DATA_SIZE].copy_from_slice(payload);
    frame[SLOT_DATA_SIZE] = slot;
    frame[SLOT_DATA_SIZE + 1..SLOT_DATA_SIZE + 3].copy_from_slice(&crc16(payload).to_le_bytes());

    let chunks = FRAME_SIZE / 7;
    let mut out = Vec::new();
    for (seq, chunk) in frame.chunks(7).enumerate() {
        let all_zero = chunk.iter().all(|&b| b == 0);
        if all_zero && seq > 0 && seq < chunks - 1 {
            continue;
        }
        let mut rep = [0u8; REPORT_SIZE];
        rep[..7].copy_from_slice(chunk);
        rep[7] = SLOT_WRITE_FLAG | seq as u8;
        out.push(rep);
    }
    out
}

/// True if `buf` (response + its CRC) carries a valid CRC.
pub fn response_crc_ok(buf: &[u8]) -> bool {
    buf.len() == HMAC_RESPONSE_SIZE + 2 && crc16(buf) == CRC_OK_RESIDUAL
}

struct Key {
    dev: HidDevice,
}

impl Key {
    fn read(&self) -> Result<[u8; REPORT_SIZE], YubiKeyError> {
        let mut buf = [0u8; REPORT_SIZE + 1]; // byte 0 is the report id
        let n = self.dev.get_feature_report(&mut buf)?;
        // Some platforms return the report id, some don't.
        let data = if n == REPORT_SIZE + 1 { &buf[1..] } else { &buf[..REPORT_SIZE] };
        let mut out = [0u8; REPORT_SIZE];
        out.copy_from_slice(data);
        Ok(out)
    }

    fn write(&self, rep: &[u8; REPORT_SIZE]) -> Result<(), YubiKeyError> {
        let mut buf = [0u8; REPORT_SIZE + 1];
        buf[1..].copy_from_slice(rep);
        self.dev.send_feature_report(&buf)?;
        Ok(())
    }

    fn wait_until_writable(&self) -> Result<(), YubiKeyError> {
        let start = Instant::now();
        loop {
            if self.read()?[7] & SLOT_WRITE_FLAG == 0 {
                return Ok(());
            }
            if start.elapsed() > Duration::from_millis(1500) {
                return Err(YubiKeyError::Timeout);
            }
            sleep(Duration::from_millis(5));
        }
    }

    fn reset(&self) {
        let mut rep = [0u8; REPORT_SIZE];
        rep[7] = DUMMY_REPORT_WRITE;
        let _ = self.write(&rep);
    }

    fn challenge_response(&self, challenge: &[u8]) -> Result<Vec<u8>, YubiKeyError> {
        // Status: [_, major, minor, build, pgmSeq, touchLevel lo, touchLevel hi, flags]
        let status = self.read()?;
        if status[5] & CONFIG2_VALID == 0 {
            return Err(YubiKeyError::SlotNotConfigured);
        }

        let payload = pad_challenge(challenge)?;
        for rep in frame_reports(SLOT_CHAL_HMAC2, &payload) {
            self.wait_until_writable()?;
            self.write(&rep)?;
        }

        // Wait for the answer. If the slot requires touch, the key sets
        // RESP_TIMEOUT_WAIT_FLAG while it blinks; allow 15 s for that.
        let start = Instant::now();
        let first = loop {
            let r = self.read()?;
            if r[7] & RESP_PENDING_FLAG != 0 {
                break r;
            }
            let limit = if r[7] & RESP_TIMEOUT_WAIT_FLAG != 0 { 15_000 } else { 2_000 };
            if start.elapsed() > Duration::from_millis(limit) {
                self.reset();
                return Err(YubiKeyError::Timeout);
            }
            sleep(Duration::from_millis(10));
        };

        let mut buf = first[..7].to_vec();
        while buf.len() < HMAC_RESPONSE_SIZE + 2 {
            let r = self.read()?;
            if r[7] & RESP_PENDING_FLAG == 0 || r[7] & SEQUENCE_MASK == 0 {
                break;
            }
            buf.extend_from_slice(&r[..7]);
        }
        self.reset();

        buf.truncate(HMAC_RESPONSE_SIZE + 2);
        if !response_crc_ok(&buf) {
            return Err(YubiKeyError::Protocol("response CRC mismatch".into()));
        }
        buf.truncate(HMAC_RESPONSE_SIZE);
        Ok(buf)
    }
}

fn is_otp_interface(info: &hidapi::DeviceInfo) -> bool {
    info.vendor_id() == YUBICO_VID
        // The OTP interface presents as a keyboard (generic desktop / keyboard).
        && ((info.usage_page() == 0x01 && info.usage() == 0x06)
            // Some Linux backends don't report usage; the OTP interface is #0.
            || (info.usage_page() == 0 && info.interface_number() == 0))
}

/// Send `challenge` to the first YubiKey found and return its 20-byte HMAC-SHA1.
pub fn challenge_response(challenge: &[u8]) -> Result<Vec<u8>, YubiKeyError> {
    let api = HidApi::new()?;
    let info = api
        .device_list()
        .find(|d| is_otp_interface(d))
        .ok_or_else(|| {
            if api.device_list().any(|d| d.vendor_id() == YUBICO_VID) {
                YubiKeyError::Unsupported(
                    "This YubiKey's OTP interface is turned off, which challenge-response needs. Use Security key (FIDO2) instead."
                        .into(),
                )
            } else {
                YubiKeyError::NotFound
            }
        })?;
    let key = Key { dev: info.open_device(&api)? };
    key.challenge_response(challenge)
}

/// Whether any YubiKey OTP interface is plugged in.
pub fn is_present() -> bool {
    HidApi::new()
        .map(|api| api.device_list().any(is_otp_interface))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc_residual_property_holds() {
        let data = b"123456789";
        let crc = crc16(data);
        let mut with = data.to_vec();
        with.extend_from_slice(&(!crc).to_le_bytes());
        assert_eq!(crc16(&with), CRC_OK_RESIDUAL);
    }

    #[test]
    fn frames_have_sequence_numbers_and_skip_zero_middles() {
        let payload = pad_challenge(&[0xAB; 32]).unwrap();
        let reps = frame_reports(SLOT_CHAL_HMAC2, &payload);
        // 70 bytes = 10 chunks of 7; chunks 5..8 are zero padding and skipped
        // (chunk 9 carries slot + crc).
        assert_eq!(reps.first().unwrap()[7], SLOT_WRITE_FLAG);
        assert_eq!(reps.last().unwrap()[7], SLOT_WRITE_FLAG | 9);
        assert!(reps.iter().all(|r| r[7] & SLOT_WRITE_FLAG != 0));
        let seqs: Vec<u8> = reps.iter().map(|r| r[7] & SEQUENCE_MASK).collect();
        assert_eq!(seqs, vec![0, 1, 2, 3, 4, 9]);
        // Slot and CRC sit in the last frame (frame bytes 64..66 => chunk 9 offsets 1..3).
        let last = reps.last().unwrap();
        assert_eq!(last[1], SLOT_CHAL_HMAC2);
        assert_eq!(u16::from_le_bytes([last[2], last[3]]), crc16(&payload));
    }

    #[test]
    fn padding_differs_from_last_byte() {
        let p = pad_challenge(&[1, 2, 0]).unwrap();
        assert_eq!(&p[..3], &[1, 2, 0]);
        assert!(p[3..].iter().all(|&b| b == 1));
        let q = pad_challenge(&[7]).unwrap();
        assert!(q[1..].iter().all(|&b| b == 0));
        assert!(pad_challenge(&[0; 64]).is_err());
    }
}
