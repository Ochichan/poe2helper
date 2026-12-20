//! The embedded PoB2 source bundle: a gzip file holding a flat container of Lua sources.
//!
//! Container layout: the ASCII magic `WLPK1\n`, a u32 LE entry count, then per entry a u16 LE
//! path length, the UTF-8 path, a u32 LE data length and the data bytes.

use flate2::read::GzDecoder;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};

pub const BUNDLE_GZ: &[u8] = include_bytes!("../../pob2/pob2-bundle.bin");
pub const PIN_JSON: &str = include_str!("../../pob2/PIN.json");
pub const SANDBOX_LUA: &str = include_str!("../../pob2/sandbox.lua");
pub const BRIDGE_LUA: &str = include_str!("../../pob2/bridge.lua");

include!(concat!(env!("OUT_DIR"), "/pob2_wl_modules.rs"));

const MAGIC: &[u8] = b"WLPK1\n";
/// Upper bound for the uncompressed container. The pinned bundle is about 40 MB.
const MAX_RAW_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalculationPin {
    pub tree_version: String,
    pub game_patch: Option<String>,
    pub coverage: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pin {
    pub commit: String,
    pub files: usize,
    pub raw_bytes: u64,
    pub calculation: CalculationPin,
    pub bundle_sha256: String,
    pub container_sha256: String,
}

pub fn pin() -> Result<Pin, String> {
    serde_json::from_str(PIN_JSON).map_err(|e| format!("PIN.json is invalid: {e}"))
}

pub struct Bundle {
    raw: Vec<u8>,
    index: HashMap<String, (usize, usize)>,
    pub pin: Pin,
}

fn hex_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, len: usize) -> Result<(usize, &'a [u8]), String> {
        let start = self.pos;
        let end = start.checked_add(len).ok_or("bundle length overflow")?;
        let slice = self.buf.get(start..end).ok_or("bundle is truncated")?;
        self.pos = end;
        Ok((start, slice))
    }

    fn u16(&mut self) -> Result<usize, String> {
        let (_, b) = self.take(2)?;
        let arr: [u8; 2] = b.try_into().map_err(|_| "bundle is truncated")?;
        Ok(usize::from(u16::from_le_bytes(arr)))
    }

    fn u32(&mut self) -> Result<usize, String> {
        let (_, b) = self.take(4)?;
        let arr: [u8; 4] = b.try_into().map_err(|_| "bundle is truncated")?;
        usize::try_from(u32::from_le_bytes(arr)).map_err(|_| "bundle length overflow".to_string())
    }
}

impl Bundle {
    pub fn from_gzip(gz: &[u8], pin: Pin) -> Result<Bundle, String> {
        if hex_sha256(gz) != pin.bundle_sha256 {
            return Err("PoB2 bundle hash does not match PIN.json".into());
        }
        let mut raw = Vec::new();
        GzDecoder::new(gz)
            .take(MAX_RAW_BYTES + 1)
            .read_to_end(&mut raw)
            .map_err(|e| format!("PoB2 bundle cannot be decompressed: {e}"))?;
        if raw.len() as u64 > MAX_RAW_BYTES {
            return Err("PoB2 bundle is larger than the allowed size".into());
        }
        if hex_sha256(&raw) != pin.container_sha256 {
            return Err("PoB2 container hash does not match PIN.json".into());
        }
        let mut reader = Reader { buf: &raw, pos: 0 };
        let (_, magic) = reader.take(MAGIC.len())?;
        if magic != MAGIC {
            return Err("PoB2 bundle has a bad magic".into());
        }
        let count = reader.u32()?;
        let mut index = HashMap::new();
        for _ in 0..count {
            let path_len = reader.u16()?;
            let (_, path) = reader.take(path_len)?;
            let path = std::str::from_utf8(path)
                .map_err(|_| "bundle path is not UTF-8")?
                .to_string();
            let data_len = reader.u32()?;
            let (start, _) = reader.take(data_len)?;
            index.insert(path, (start, data_len));
        }
        Ok(Bundle { raw, index, pin })
    }

    pub fn get(&self, path: &str) -> Option<&[u8]> {
        let (start, len) = *self.index.get(path)?;
        self.raw.get(start..start.checked_add(len)?)
    }

    /// Total size of all entries, which is what `PIN.json` records as `rawBytes`.
    pub fn data_bytes(&self) -> usize {
        self.index.values().map(|(_, len)| len).sum()
    }

    pub fn len(&self) -> usize {
        self.index.len()
    }

    pub fn is_empty(&self) -> bool {
        self.index.is_empty()
    }

    /// Normalizes a relative bundle path, rejecting absolute paths, backslashes, and `..`.
    pub fn read(&self, path: &str) -> Option<&[u8]> {
        if path.starts_with('/') || path.contains('\\') {
            return None;
        }
        let mut parts = Vec::new();
        for seg in path.split('/') {
            match seg {
                "" | "." => {}
                ".." => return None,
                s => parts.push(s),
            }
        }
        self.get(&parts.join("/"))
    }
}

static SHARED: Mutex<Option<Arc<Bundle>>> = Mutex::new(None);

pub fn shared() -> Result<Arc<Bundle>, String> {
    let mut slot = SHARED.lock().map_err(|_| "bundle lock is poisoned")?;
    if let Some(b) = slot.as_ref() {
        return Ok(Arc::clone(b));
    }
    let bundle = Arc::new(Bundle::from_gzip(BUNDLE_GZ, pin()?)?);
    *slot = Some(Arc::clone(&bundle));
    Ok(bundle)
}
