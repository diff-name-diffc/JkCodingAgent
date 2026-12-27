//! 编辑器、画板、SSH 备忘录、日志快照共用同目录原子替换。

use std::fs;
use std::io::{self, Write};
use std::path::Path;

pub(crate) fn atomic_write(path: &Path, content: impl AsRef<[u8]>) -> Result<(), String> {
    let permissions = match path.symlink_metadata() {
        Ok(meta) if meta.is_file() => Some(meta.permissions()),
        Ok(_) => return Err(format!("只允许替换普通文件：{}", path.display())),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("读取文件属性失败（{}）：{error}", path.display())),
    };
    let temp = path.with_file_name(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temp)
        .map_err(|error| format!("创建临时文件失败（{}）：{error}", path.display()))?;

    let replace = move || -> io::Result<()> {
        file.write_all(content.as_ref())?;
        // 新文件保持私有。编辑已有文件需保留可执行位等权限。
        if let Some(mode) = permissions {
            file.set_permissions(mode)?;
        }
        file.sync_all()?;
        drop(file);
        Ok(())
    };
    if let Err(error) = replace().and_then(|_| fs::rename(&temp, path)) {
        let msg = format!("保存文件失败（{}）：{error}", path.display());
        if let Err(cleanup) = fs::remove_file(&temp) {
            return Err(format!(
                "{msg}。清理临时文件失败（{}）：{cleanup}",
                temp.display()
            ));
        }
        return Err(msg);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn replacing_a_file_never_touches_sibling_temporary_files() {
        let temp = TempDirGuard::new("atomic-file");
        let path = temp.path().join("item.json");
        let sibling = path.with_extension("tmp");
        fs::write(&sibling, "原文").unwrap();
        atomic_write(&path, "初始").unwrap();
        atomic_write(&path, "更新").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "更新");
        assert_eq!(fs::read_to_string(sibling).unwrap(), "原文");
        assert!(atomic_write(temp.path(), "无效").is_err());
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn private_on_create_preserves_mode_on_edit_and_rejects_links() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let temp = TempDirGuard::new("atomic-mode");
        let path = temp.path().join("run");
        let mode = || path.metadata().unwrap().permissions().mode() & 0o777;
        atomic_write(&path, "第一版").unwrap();
        assert_eq!(mode(), 0o600);
        fs::set_permissions(&path, fs::Permissions::from_mode(0o751)).unwrap();
        atomic_write(&path, "第二版").unwrap();
        assert_eq!(mode(), 0o751);
        let link = temp.path().join("alias");
        symlink(&path, &link).unwrap();
        assert!(atomic_write(&link, "第三版").is_err());
        assert!(link.is_symlink());
        assert_eq!(fs::read_to_string(path).unwrap(), "第二版");
    }
}
