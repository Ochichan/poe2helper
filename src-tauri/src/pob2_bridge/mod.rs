//! Embedded Path of Building 2 engine: a LuaJIT VM on its own thread, fed from a bundle that is
//! compiled into the executable. The host reads no files, starts no processes and opens no
//! sockets on behalf of the Lua code.

pub mod bundle;
pub mod engine;
pub mod vm;

#[cfg(test)]
mod tests;

use engine::Engine;
use serde::Serialize;
use std::sync::Arc;

/// The public methods defined by `pob2/wl/*.lua`. A test compares this list with the VM.
pub const POB2_METHODS: &[&str] = &[
    "ablateCandidate",
    "batchEvaluateCandidates",
    "calcsBreakdown",
    "calcsSheet",
    "calcsSkillOptions",
    "configOptions",
    "craftItem",
    "equippedItems",
    "exportXml",
    "gemSwapPower",
    "importCharacter",
    "itemAffixes",
    "itemBases",
    "itemSwapPower",
    "itemTypes",
    "loadBuild",
    "newBuild",
    "nodePower",
    "outputs",
    "parseItem",
    "powerBase",
    "rareTemplate",
    "rareTemplates",
    "scanUniqueSynergies",
    "setCalcMode",
    "setCalcsSkill",
    "setConfig",
    "setFullDps",
    "setItemRolls",
    "setMainSkill",
    "slotNames",
    "socketables",
    "statBreakdown",
    "status",
    "uniqueItem",
    "uniques",
];

pub struct Pob2State {
    engine: Arc<Engine>,
}

impl Default for Pob2State {
    fn default() -> Self {
        Pob2State {
            engine: Arc::new(Engine::default()),
        }
    }
}

impl Pob2State {
    pub fn engine(&self) -> Arc<Engine> {
        Arc::clone(&self.engine)
    }

    pub fn shutdown(&self) {
        self.engine.shutdown();
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pob2Status {
    pub available: bool,
    pub booted: bool,
    pub pob_commit: Option<String>,
    pub boot_ms: Option<u64>,
    pub last_error: Option<String>,
}

#[tauri::command]
pub async fn pob2_status(state: tauri::State<'_, Pob2State>) -> Result<Pob2Status, String> {
    let s = state.engine.status();
    Ok(Pob2Status {
        available: true,
        booted: s.booted,
        pob_commit: bundle::pin().ok().map(|p| p.commit),
        boot_ms: s.boot_ms,
        last_error: s.last_error,
    })
}

#[tauri::command]
pub async fn pob2_call(
    state: tauri::State<'_, Pob2State>,
    method: String,
    args: String,
) -> Result<String, String> {
    let engine = state.engine();
    engine.call(method, args).await
}
