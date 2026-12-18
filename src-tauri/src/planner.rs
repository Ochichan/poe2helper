use crate::build_downloads::{file_stem, write_downloads, GuideDownload};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

#[tauri::command(async)]
pub fn build_planner_dir_exists(path: String) -> bool {
    Path::new(&path).is_absolute() && Path::new(&path).is_dir()
}

#[tauri::command(async)]
pub fn choose_build_planner_dir() -> Result<Option<String>, String> {
    let mut cmd;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd = Command::new("powershell.exe");
        cmd.creation_flags(0x08000000).args([
            "-NoProfile",
            "-STA",
            "-Command",
            r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Path of Exile 2 - BuildPlanner'
if ($dialog.ShowDialog() -eq 'OK') { [Console]::Write($dialog.SelectedPath) }"#,
        ]);
    }
    #[cfg(target_os = "macos")]
    {
        cmd = Command::new("/usr/bin/osascript");
        cmd.args([
            "-e",
            r#"POSIX path of (choose folder with prompt "Path of Exile 2 - BuildPlanner")"#,
        ]);
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        cmd = Command::new("zenity");
        cmd.args(["--file-selection", "--directory"]);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("폴더 선택 창을 열지 못했습니다. 경로를 직접 입력하세요. {e}"))?;
    if !output.status.success() {
        if String::from_utf8_lossy(&output.stderr).contains("(-128)")
            || (output.status.code() == Some(1) && output.stderr.is_empty())
        {
            return Ok(None);
        }
        return Err("폴더를 선택하지 못했습니다. 경로를 직접 입력하세요.".into());
    }
    let path = String::from_utf8(output.stdout).map_err(|e| e.to_string())?;
    let path = path.trim_end_matches(['\r', '\n']);
    Ok((!path.is_empty()).then(|| path.to_owned()))
}

#[tauri::command(async)]
pub fn open_build_planner_dir(path: String) -> Result<(), String> {
    if !build_planner_dir_exists(path.clone()) {
        return Err("폴더가 없습니다. 저장 경로를 다시 확인하세요.".into());
    }
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "/usr/bin/open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let program = "xdg-open";
    Command::new(program)
        .arg(path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn write_guide(target: &Path, content: String, replace: bool) -> Result<PathBuf, String> {
    let name = target
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("파일 이름을 확인하세요.")?;
    let dir = target
        .parent()
        .filter(|p| p.is_absolute())
        .ok_or("저장할 폴더의 전체 경로를 확인하세요.")?;
    if !name.ends_with(".build") {
        return Err(".build 파일만 저장할 수 있습니다.".into());
    }
    file_stem(name)?;
    if !replace {
        return Ok(write_downloads(
            dir,
            &[GuideDownload {
                name: name.into(),
                content,
            }],
        )?
        .remove(0));
    }
    let guide: serde_json::Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    if guide
        .get("name")
        .and_then(|v| v.as_str())
        .is_none_or(|s| s.trim().is_empty())
    {
        return Err("가이드 이름을 확인하세요.".into());
    }
    if !target.is_file() || target.is_symlink() {
        return Err("교체할 원본을 확인할 수 없습니다. 새 이름으로 저장하세요.".into());
    }
    // Same-directory staging keeps the original intact if writing or replacing fails.
    let mut id = [0u8; 8];
    getrandom::fill(&mut id).map_err(|e| e.to_string())?;
    let temp = dir.join(format!(".wl-{:x}.tmp", u64::from_le_bytes(id)));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| e.to_string())?;
    let result = file
        .write_all(content.as_bytes())
        .and_then(|_| file.sync_all());
    drop(file);
    if let Err(e) = result.and_then(|_| fs::rename(&temp, target)) {
        let _ = fs::remove_file(&temp);
        return Err(e.to_string());
    }
    Ok(target.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn planner_keeps_original_until_valid_explicit_replacement() {
        let mut id = [0u8; 8];
        getrandom::fill(&mut id).unwrap();
        let dir = std::env::temp_dir().join(format!("wl 한글 {:x}", u64::from_le_bytes(id)));
        let target = dir.join("번개 화살.build");
        let guide = r#"{"name":"new"}"#;
        assert_eq!(
            write_guide(&target, r#"{"name":"old"}"#.into(), false).unwrap(),
            target
        );
        let copy = write_guide(&target, guide.into(), false).unwrap();
        assert_eq!(copy, dir.join("번개 화살 (2).build"));
        assert!(write_guide(&target, "broken".into(), true).is_err());
        assert!(write_guide(&dir.join("CON.build"), guide.into(), false).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"name":"old"}"#);
        write_guide(&target, guide.into(), true).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), guide);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }
}
