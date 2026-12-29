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
    "timelessProbe",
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
    pub calculation_tree_version: Option<String>,
    pub calculation_game_patch: Option<String>,
    pub calculation_coverage: Option<String>,
    pub boot_ms: Option<u64>,
    pub last_error: Option<String>,
}

#[tauri::command]
pub async fn pob2_status(state: tauri::State<'_, Pob2State>) -> Result<Pob2Status, String> {
    let s = state.engine.status();
    let pin = bundle::pin().ok();
    Ok(Pob2Status {
        available: true,
        booted: s.booted,
        pob_commit: pin.as_ref().map(|p| p.commit.clone()),
        calculation_tree_version: pin.as_ref().map(|p| p.calculation.tree_version.clone()),
        calculation_game_patch: pin.as_ref().and_then(|p| p.calculation.game_patch.clone()),
        calculation_coverage: pin.as_ref().map(|p| p.calculation.coverage.clone()),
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
