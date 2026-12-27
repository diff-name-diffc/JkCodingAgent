use super::*;

fn test_db() -> (DispatcherDb, crate::test_util::TempDirGuard) {
    let dir = crate::test_util::TempDirGuard::new("aha-category-config");
    (
        DispatcherDb::new(dir.path().join("jkbot.sqlite3")).expect("create test dispatcher db"),
        dir,
    )
}

#[test]
fn init_backfills_default_category_configs() {
    let (db, _dir) = test_db();

    let categories = db.list_chat_categories().expect("list categories");
    let configs = db
        .list_chat_category_agent_configs()
        .expect("list category configs");

    assert!(!categories.is_empty());
    assert_eq!(categories.len(), configs.len());
    assert!(configs
        .iter()
        .all(|config| !config.system_prompt.trim().is_empty()));
    let tech = configs
        .iter()
        .find(|config| config.category_id == "tech")
        .expect("tech config exists");
    let life = configs
        .iter()
        .find(|config| config.category_id == "life")
        .expect("life config exists");
    assert_ne!(tech.system_prompt, life.system_prompt);
    let catalog = crate::agent::tools_core::business_tool_catalog();
    for config in &configs {
        for name in &config.allowed_tools {
            assert!(
                catalog.iter().any(|spec| spec.name == name),
                "分类 {} 引用了未注册工具 {name}",
                config.category_id
            );
        }
    }
    assert!(tech.allowed_tools.contains(&"ssh_exec".to_string()));
    assert!(!life.allowed_tools.contains(&"ssh_exec".to_string()));
    assert!(!tech.allowed_tools.contains(&"local_zsh".to_string()));
}

#[test]
fn only_exact_legacy_category_prompts_are_updated_on_read() {
    let (db, _dir) = test_db();
    for (category_id, current, previous) in [
        ("tech", "ssh_memo_get", "ssh_memo_read"),
        (
            "general",
            "缺少事实依据时向用户核实来源。内置浏览器只能打开网址，不能读取网页。",
            "缺少事实依据时再使用浏览器读取公开信息。",
        ),
        (
            "work",
            "工程修改与正式成果仅写入已授权的工作目录",
            "用户要求的工程修改与正式成果写入已绑定的共享工程目录",
        ),
    ] {
        let (_, default) = db.chat_turn_config(category_id).unwrap();
        let legacy = default.replace(current, previous);
        assert_ne!(legacy, default);
        let custom = format!("{legacy} ");
        for (stored, expected) in [(&legacy, &default), (&custom, &custom)] {
            db.conn().unwrap().execute(
                "UPDATE chat_category_agent_configs SET system_prompt = ?1 WHERE category_id = ?2",
                params![stored, category_id],
            ).unwrap();
            assert_eq!(&db.chat_turn_config(category_id).unwrap().1, expected);
            let config = db
                .list_chat_category_agent_configs()
                .unwrap()
                .into_iter()
                .find(|config| config.category_id == category_id)
                .unwrap();
            assert_eq!(&config.system_prompt, expected);
            let raw: String = db
                .conn()
                .unwrap()
                .query_row(
                    "SELECT system_prompt FROM chat_category_agent_configs WHERE category_id = ?1",
                    [category_id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(&raw, stored, "读取时不能改写用户数据");
        }
    }
}

#[test]
fn listing_configs_repairs_missing_rows() {
    let (db, _dir) = test_db();
    db.conn()
        .expect("db conn")
        .execute(
            "DELETE FROM chat_category_agent_configs WHERE category_id = 'tech'",
            [],
        )
        .expect("delete one config");

    let configs = db
        .list_chat_category_agent_configs()
        .expect("list category configs");

    assert!(configs.iter().any(|config| config.category_id == "tech"));
}

#[test]
fn corrupt_config_json_degrades_on_read_and_self_heals_on_save() {
    let (db, _dir) = test_db();
    db.conn()
        .expect("db conn")
        .execute(
            "UPDATE chat_category_agent_configs
             SET allowed_tools_json = '{not valid json'
             WHERE category_id = 'tech'",
            [],
        )
        .expect("corrupt one config row");

    // 读取不得因单行坏数据整体失败：设置页按禁用展示，运行时拒绝坏配置。
    let configs = db
        .list_chat_category_agent_configs()
        .expect("list category configs despite corrupt row");
    let tech = configs
        .iter()
        .find(|config| config.category_id == "tech")
        .expect("tech config still readable");
    assert_eq!(tech.allowed_tools, ["@business:none"]);
    assert!(db.chat_turn_config("tech").is_err());

    // 保存路径修复 JSON，但不得自动恢复工具权限。
    let mut repaired = configs.clone();
    let tech_config = repaired
        .iter_mut()
        .find(|config| config.category_id == "tech")
        .expect("tech config to save");
    tech_config.system_prompt = "repaired prompt".to_string();
    let saved = db
        .save_chat_category_agent_configs(&repaired)
        .expect("save category configs after corruption");
    let tech_saved = saved
        .iter()
        .find(|config| config.category_id == "tech")
        .expect("tech config after save");
    assert_eq!(tech_saved.system_prompt, "repaired prompt");

    // 再次读取确认坏行已被修复为明确禁用的工具列表。
    let raw_tools: String = db
        .conn()
        .expect("db conn")
        .query_row(
            "SELECT allowed_tools_json FROM chat_category_agent_configs WHERE category_id = 'tech'",
            [],
            |row| row.get(0),
        )
        .expect("read repaired json");
    assert_eq!(
        serde_json::from_str::<Vec<String>>(&raw_tools).unwrap(),
        ["@business:none"]
    );
}

#[test]
fn repairing_other_categories_never_restores_corrupt_permissions() {
    let (db, _dir) = test_db();
    let other = db
        .list_chat_category_agent_configs()
        .unwrap()
        .into_iter()
        .find(|config| config.category_id == "life")
        .unwrap();
    for missing in [true, false] {
        let conn = db.conn().unwrap();
        conn.execute(
            "UPDATE chat_category_agent_configs SET allowed_tools_json = 'invalid' WHERE category_id = 'tech'",
            [],
        ).unwrap();
        if missing {
            conn.execute(
                "DELETE FROM chat_category_agent_configs WHERE category_id = 'work'",
                [],
            )
            .unwrap();
            db.list_chat_category_agent_configs().unwrap();
        } else {
            db.save_chat_category_agent_configs(std::slice::from_ref(&other))
                .unwrap();
        }
        let (tools, _) = db.chat_turn_config("tech").unwrap();
        assert_eq!(tools, ["@business:none"]);
    }
}

#[test]
fn deleting_missing_category_reports_error() {
    let (db, _dir) = test_db();
    let error = db
        .delete_chat_category("no-such-category")
        .expect_err("deleting a missing category must fail");
    assert!(error.to_string().contains("聊天分类不存在"));
}

#[test]
fn deleting_existing_category_succeeds() {
    let (db, _dir) = test_db();
    let category = db
        .create_chat_category("待删除", "Folder", "#222222", None, None)
        .expect("create category");
    db.delete_chat_category(&category.id)
        .expect("delete existing category");
    let remaining = db.list_chat_categories().expect("list categories");
    assert!(remaining.iter().all(|item| item.id != category.id));
}

#[test]
fn creating_category_creates_agent_config() {
    let (db, _dir) = test_db();
    let category = db
        .create_chat_category("测试", "Folder", "#111111", None, None)
        .expect("create category");

    let configs = db
        .list_chat_category_agent_configs()
        .expect("list category configs");

    assert!(configs
        .iter()
        .any(|config| config.category_id == category.id));
}

#[test]
fn corrupt_settings_block_new_custom_defaults_but_not_builtin_backfill() {
    let (db, _dir) = test_db();
    let mut settings = db.get_settings_v2().unwrap();
    settings.chat.allowed_tools = vec!["@business:none".to_owned()];
    db.save_settings_v2(&settings).unwrap();
    let existing = db
        .create_chat_category("旧分类", "Folder", "", None, None)
        .unwrap();
    db.conn()
        .unwrap()
        .execute_batch(
            "UPDATE dispatcher_settings SET settings_json = '{broken' WHERE id = 'default';
         DELETE FROM chat_category_agent_configs WHERE category_id = 'tech';",
        )
        .unwrap();

    let error = db
        .create_chat_category("损坏配置", "Folder", "", None, None)
        .expect_err("不得因全局配置损坏创建全量权限分类");
    assert!(error.to_string().contains("全局设置"));
    assert!(!db
        .list_chat_categories()
        .unwrap()
        .iter()
        .any(|c| c.name == "损坏配置"));
    let configs = db.list_chat_category_agent_configs().unwrap();
    assert!(configs.iter().any(|c| c.category_id == "tech"));
    assert_eq!(
        db.chat_turn_config(&existing.id).unwrap().0,
        ["@business:none"]
    );
}

#[test]
fn creating_category_can_override_agent_config() {
    let (db, _dir) = test_db();
    let category = db
        .create_chat_category(
            "自定义",
            "Folder",
            "#111111",
            Some(vec!["browser_open_url".to_string()]),
            Some("custom prompt"),
        )
        .expect("create category");

    let configs = db
        .list_chat_category_agent_configs()
        .expect("list category configs");
    let config = configs
        .iter()
        .find(|config| config.category_id == category.id)
        .expect("new category config");

    assert_eq!(config.system_prompt, "custom prompt");
    assert_eq!(config.allowed_tools, vec!["browser_open_url".to_string()]);
}

#[test]
fn session_resolves_its_category_agent_config() {
    let (db, _dir) = test_db();
    let configs = db
        .save_chat_category_agent_configs(&[ChatCategoryAgentConfig {
            category_id: "tech".to_string(),
            category_name: "技术".to_string(),
            allowed_tools: vec!["browser_open_url".to_string()],
            system_prompt: "tech prompt".to_string(),
            project_directories: Vec::new(),
            created_at: String::new(),
            updated_at: String::new(),
        }])
        .expect("save category configs");
    assert!(configs.iter().any(|config| config.category_id == "tech"));

    let bind_thread = |id: &str, kind: &str, category_id: &str, project_id: &str| {
        db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
            thread_id: id.to_string(),
            kind: kind.to_string(),
            category_id: category_id.to_string(),
            project_id: project_id.to_string(),
            custom_title: None,
            cwd: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        })
        .unwrap();
    };
    bind_thread("tech-s1", "chat", "tech", "");
    let config = db
        .get_kernel_thread_category_config("tech-s1")
        .expect("get session category config")
        .expect("session has category config");

    assert_eq!(config.category_id, "tech");
    assert_eq!(config.system_prompt, "tech prompt");
    assert_eq!(config.allowed_tools, vec!["browser_open_url".to_string()]);
}

#[test]
fn category_directories_are_normalized_and_shared_by_its_chat_sessions() {
    let (db, dir) = test_db();
    let project = dir.path().join("project");
    let artifacts = dir.path().join("artifacts");
    std::fs::create_dir(&project).unwrap();
    std::fs::create_dir(&artifacts).unwrap();
    let mut config = db
        .list_chat_category_agent_configs()
        .unwrap()
        .into_iter()
        .find(|config| config.category_id == "tech")
        .unwrap();
    config.project_directories = vec![
        project.display().to_string(),
        artifacts.display().to_string(),
        project.join(".").display().to_string(),
    ];
    db.save_chat_category_agent_configs(&[config]).unwrap();
    let expected = [project, artifacts]
        .iter()
        .map(|path| path.canonicalize().unwrap().display().to_string())
        .collect::<Vec<_>>();
    for id in ["cat-s1", "cat-s2"] {
        db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
            thread_id: id.to_string(),
            kind: "chat".to_string(),
            category_id: "tech".to_string(),
            project_id: String::new(),
            custom_title: None,
            cwd: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        })
        .unwrap();
        let config = db.get_kernel_thread_category_config(id).unwrap().unwrap();
        assert_eq!(config.project_directories, expected);
    }
    db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
        thread_id: "proj-s1".to_string(),
        kind: "project".to_string(),
        category_id: String::new(),
        project_id: "unrelated-project".to_string(),
        custom_title: None,
        cwd: String::new(),
        created_at: "2026-01-01T00:00:00Z".to_string(),
        updated_at: "2026-01-01T00:00:00Z".to_string(),
    })
    .unwrap();
    assert!(db
        .get_kernel_thread_category_config("proj-s1")
        .unwrap()
        .is_none());
}

#[test]
fn invalid_directories_reject_the_whole_settings_batch_before_writing() {
    let (db, _dir) = test_db();
    let mut configs = db.list_chat_category_agent_configs().unwrap();
    let original_prompt = configs[0].system_prompt.clone();
    configs[0].system_prompt = "不应保存".to_string();
    configs[1].project_directories = vec!["relative/project".to_string()];
    let error = db.save_chat_category_agent_configs(&configs).unwrap_err();
    assert!(format!("{error:#}").contains("绝对路径"));
    let saved = db.list_chat_category_agent_configs().unwrap();
    assert_eq!(saved[0].system_prompt, original_prompt);
    assert!(saved
        .iter()
        .all(|config| config.project_directories.is_empty()));
}

#[test]
fn corrupted_directory_json_fails_loudly_and_is_not_repaired_to_empty() {
    let (db, _dir) = test_db();
    let mut other_config = db
        .list_chat_category_agent_configs()
        .unwrap()
        .into_iter()
        .find(|config| config.category_id == "life")
        .unwrap();
    let original_prompt = other_config.system_prompt.clone();
    db.conn()
        .unwrap()
        .execute(
            "UPDATE chat_category_agent_configs SET project_directories_json = '{broken',
             allowed_tools_json = 'broken' WHERE category_id = 'tech'",
            [],
        )
        .unwrap();
    let error = db.list_chat_category_agent_configs().unwrap_err();
    assert!(format!("{error:#}").contains("tech 的共享工程目录配置 JSON 损坏"));
    db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
        thread_id: "corrupt-s1".to_string(),
        kind: "chat".to_string(),
        category_id: "tech".to_string(),
        project_id: String::new(),
        custom_title: None,
        cwd: String::new(),
        created_at: "2026-01-01T00:00:00Z".to_string(),
        updated_at: "2026-01-01T00:00:00Z".to_string(),
    })
    .unwrap();
    assert!(db.get_kernel_thread_category_config("corrupt-s1").is_err());
    other_config.system_prompt = "失败的更新".to_string();
    assert!(db
        .save_chat_category_agent_configs(&[other_config])
        .is_err());
    let conn = db.conn().unwrap();
    let corrupted: String = conn
        .query_row(
            "SELECT project_directories_json FROM chat_category_agent_configs WHERE category_id = 'tech'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(corrupted, "{broken");
    let prompt: String = conn
        .query_row(
            "SELECT system_prompt FROM chat_category_agent_configs WHERE category_id = 'life'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(prompt, original_prompt, "读取错误必须回滚整个保存事务");
}
