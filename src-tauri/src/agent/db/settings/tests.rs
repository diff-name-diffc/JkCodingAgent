use super::*;

fn test_db() -> (DispatcherDb, crate::test_util::TempDirGuard) {
    let dir = crate::test_util::TempDirGuard::new("aha-settings");
    (
        DispatcherDb::new(dir.path().join("jkbot.sqlite3")).unwrap(),
        dir,
    )
}

/// 落库形态（stored-form JSON）：断言「库引用槽位剥离凭据」等落库约定
/// 时经它读取，不再依赖列名（v12 起整对象单列存储）。
fn stored_json(db: &DispatcherDb) -> serde_json::Value {
    let conn = db.conn().unwrap();
    let raw: String = conn
        .query_row(
            "SELECT settings_json FROM dispatcher_settings WHERE id='default'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    serde_json::from_str(&raw).unwrap()
}

fn library_provider(id: &str, enabled: bool) -> ModelProvider {
    ModelProvider {
        id: id.to_string(),
        name: "示例服务商".to_string(),
        url: "https://api.example.com/v1".to_string(),
        api_key: "sk-lib".to_string(),
        enabled,
    }
}

fn library_entry(id: &str, enabled: bool) -> ModelLibraryEntry {
    ModelLibraryEntry {
        id: id.to_string(),
        provider_id: "p1".to_string(),
        category: "text".to_string(),
        url: String::new(),
        api_key: String::new(),
        model: "lib-model".to_string(),
        alias: "库条目".to_string(),
        enabled,
        max_tokens: None,
        context_window: None,
    }
}

fn settings_with_entry(entry: ModelLibraryEntry, provider: ModelProvider) -> AhaSettingsV2 {
    AhaSettingsV2 {
        model_providers: vec![provider],
        model_library: vec![entry],
        ..Default::default()
    }
}

#[test]
fn save_returns_resolved_form_for_library_references() {
    // 前端 saveNow 成功后直接以保存返回值回写本地状态，返回值必须是
    // 读取口径（库引用回填凭据）：返回落库剥离形态会让用途页把生效绑定
    // 误判为「条目已停用或不在模型库中」（getPurposeBinding 要求 url 非空）。
    let (db, _dir) = test_db();
    let mut settings = settings_with_entry(library_entry("e1", true), library_provider("p1", true));
    settings.shared.image_model_configs = vec![DispatcherModelConfig {
        library_id: "e1".to_string(),
        active: true,
        ..Default::default()
    }];
    let saved = db.save_settings_v2(&settings).unwrap();
    let slot = &saved.shared.image_model_configs[0];
    assert_eq!(slot.library_id, "e1");
    assert_eq!(slot.url, "https://api.example.com/v1");
    assert_eq!(slot.api_key, "sk-lib");
    assert_eq!(slot.model, "lib-model");

    // 返回口径与读取口径逐字段一致（写后读回不漂移）。
    let loaded = db.get_settings_v2().unwrap();
    assert_eq!(
        serde_json::to_value(&saved).unwrap(),
        serde_json::to_value(&loaded).unwrap()
    );
}

#[test]
fn reference_entries_strip_credentials_on_store_and_resolve_on_load() {
    let (db, _dir) = test_db();
    let mut settings = settings_with_entry(library_entry("e1", true), library_provider("p1", true));
    settings.project.chat_model_configs = vec![DispatcherModelConfig {
        library_id: "e1".to_string(),
        active: true,
        ..Default::default()
    }];
    db.save_settings_v2(&settings).unwrap();

    // 落库形态：引用槽位与模型条目都不含凭据（凭据只保存在服务商上）。
    let stored = stored_json(&db);
    let slot = &stored["project"]["chatModelConfigs"][0];
    assert_eq!(slot["libraryId"], "e1");
    assert_eq!(slot["apiKey"], "");
    assert_eq!(stored["modelLibrary"][0]["providerId"], "p1");
    assert!(stored["modelLibrary"][0].get("apiKey").is_none());
    assert_eq!(stored["modelProviders"][0]["apiKey"], "sk-lib");

    // 读取形态：凭据由库回填，运行期消费方无感知。
    let loaded = db.get_settings_v2().unwrap();
    let chat = &loaded.project.chat_model_configs[0];
    assert_eq!(chat.library_id, "e1");
    assert_eq!(chat.api_key, "sk-lib");
    assert_eq!(chat.model, "lib-model");
}

#[test]
fn reference_to_disabled_entry_resolves_empty() {
    let (db, _dir) = test_db();
    let mut settings =
        settings_with_entry(library_entry("e1", false), library_provider("p1", true));
    settings.chat.chat_model_configs = vec![DispatcherModelConfig {
        library_id: "e1".to_string(),
        active: true,
        ..Default::default()
    }];
    db.save_settings_v2(&settings).unwrap();

    let loaded = db.get_settings_v2().unwrap();
    let entry = &loaded.chat.chat_model_configs[0];
    assert_eq!(entry.library_id, "e1");
    assert!(entry.url.is_empty() && entry.api_key.is_empty() && entry.model.is_empty());
    assert!(
        entry.max_tokens.is_none() && entry.context_window.is_none(),
        "停用条目的容量必须与凭据一起清空"
    );

    // 服务商停用同样使挂载其下的启用模型解析为空。
    let mut settings = db.get_settings_v2().unwrap();
    settings.model_library[0].enabled = true;
    settings.model_providers[0].enabled = false;
    db.save_settings_v2(&settings).unwrap();
    let loaded = db.get_settings_v2().unwrap();
    let entry = &loaded.chat.chat_model_configs[0];
    assert_eq!(entry.library_id, "e1");
    assert!(entry.url.is_empty() && entry.api_key.is_empty() && entry.model.is_empty());
}

#[test]
fn one_provider_serves_multiple_models_with_shared_credentials() {
    let (db, _dir) = test_db();
    let mut first = library_entry("e1", true);
    first.model = "gpt-4o-mini".to_string();
    let mut second = library_entry("e2", true);
    second.model = "gpt-4o".to_string();
    second.context_window = Some(128_000);
    let mut settings = settings_with_entry(first, library_provider("p1", true));
    settings.model_library.push(second);
    settings.chat.chat_model_configs = vec![DispatcherModelConfig {
        library_id: "e2".to_string(),
        active: true,
        ..Default::default()
    }];
    db.save_settings_v2(&settings).unwrap();

    let loaded = db.get_settings_v2().unwrap();
    assert_eq!(loaded.model_library.len(), 2);
    let slot = &loaded.chat.chat_model_configs[0];
    assert_eq!(slot.model, "gpt-4o");
    assert_eq!(slot.library_id, "e2");
    assert_eq!(slot.url, "https://api.example.com/v1");
    assert_eq!(slot.api_key, "sk-lib");
    assert_eq!(slot.context_window, Some(128_000));
}

#[test]
fn legacy_entries_with_same_endpoint_merge_into_one_provider() {
    let (db, _dir) = test_db();
    let raw = serde_json::json!({
        "chat": { "chatModelConfigs": [{ "libraryId": "m1", "active": true }] },
        "modelLibrary": [
            { "id": "m1", "category": "text", "model": "model-a", "url": "https://legacy.example.com/v1", "apiKey": "sk-1" },
            { "id": "m2", "category": "text", "model": "model-b", "url": "https://legacy.example.com/v1", "apiKey": "sk-1" }
        ]
    });
    db.conn()
        .unwrap()
        .execute(
            "INSERT OR REPLACE INTO dispatcher_settings (id, settings_json) VALUES ('default', ?1)",
            [raw.to_string()],
        )
        .unwrap();

    let loaded = db.get_settings_v2().unwrap();
    assert_eq!(loaded.model_providers.len(), 1);
    assert_eq!(loaded.model_providers[0].name, "legacy.example.com");
    assert_eq!(
        loaded.model_library[0].provider_id,
        loaded.model_library[1].provider_id
    );
    let slot = &loaded.chat.chat_model_configs[0];
    assert_eq!(slot.model, "model-a");
    assert_eq!(slot.api_key, "sk-1");
    assert_eq!(slot.url, "https://legacy.example.com/v1");

    db.save_settings_v2(&loaded).unwrap();
    let stored = stored_json(&db);
    assert_eq!(stored["modelProviders"].as_array().unwrap().len(), 1);
    assert!(stored["modelLibrary"][0].get("url").is_none());
    assert!(stored["modelLibrary"][1].get("apiKey").is_none());
}

#[test]
fn capacity_fields_strip_on_store_and_backfill_on_load() {
    let (db, _dir) = test_db();
    let mut entry = library_entry("e1", true);
    entry.max_tokens = Some(65_536);
    entry.context_window = Some(1_000_000);
    let mut settings = settings_with_entry(entry, library_provider("p1", true));
    settings.chat.chat_model_configs = vec![DispatcherModelConfig {
        library_id: "e1".to_string(),
        active: true,
        // 槽位携带的陈旧容量：保存必须剥离，读取必须由库条目回填覆盖。
        max_tokens: Some(999),
        context_window: Some(999),
        ..Default::default()
    }];
    db.save_settings_v2(&settings).unwrap();

    let stored = stored_json(&db);
    let slot = &stored["chat"]["chatModelConfigs"][0];
    assert_eq!(slot["libraryId"], "e1");
    assert!(
        slot.get("maxTokens").is_none() && slot.get("contextWindow").is_none(),
        "引用槽位的容量必须随凭据一起剥离：{slot}"
    );

    let loaded = db.get_settings_v2().unwrap();
    let chat = &loaded.chat.chat_model_configs[0];
    assert_eq!(chat.max_tokens, Some(65_536));
    assert_eq!(chat.context_window, Some(1_000_000));
}

#[test]
fn out_of_range_entry_capacity_is_normalized_to_unset() {
    let (db, _dir) = test_db();
    let mut entry = library_entry("e1", true);
    entry.max_tokens = Some(10); // 低于下限 1024
    entry.context_window = Some(200_000_000); // 高于上限 100M
    let settings = AhaSettingsV2 {
        model_library: vec![entry],
        ..Default::default()
    };
    db.save_settings_v2(&settings).unwrap();

    let loaded = db.get_settings_v2().unwrap();
    assert_eq!(loaded.model_library[0].max_tokens, None);
    assert_eq!(loaded.model_library[0].context_window, None);
}

/// 工具超时默认的越界键在保存/读取两侧都被剥离（视同未配置，回退
/// 策略表默认），合法键原样保留；写后读回不漂移。
#[test]
fn tool_timeouts_out_of_range_keys_are_stripped_on_roundtrip() {
    let (db, _dir) = test_db();
    let settings = AhaSettingsV2 {
        tool_timeouts: ToolTimeoutSettings {
            generate_image_secs: Some(5), // 低于下限 30
            edit_image_secs: Some(180),   // 合法
            fetch_image_secs: Some(999),  // 高于上限 300
        },
        ..Default::default()
    };
    let saved = db.save_settings_v2(&settings).unwrap();
    assert_eq!(saved.tool_timeouts.generate_image_secs, None);
    assert_eq!(saved.tool_timeouts.edit_image_secs, Some(180));
    assert_eq!(saved.tool_timeouts.fetch_image_secs, None);

    let loaded = db.get_settings_v2().unwrap();
    assert_eq!(loaded.tool_timeouts, saved.tool_timeouts);
}

#[test]
fn reads_legacy_settings_and_drops_obsolete_options_on_next_save() {
    let (db, _dir) = test_db();
    let raw = r#"{"theme":"dark","shared":{"ttsModelConfigs":[]},"chat":{"summaryModelConfigs":[],"allowedTools":["@business:none"]},"modelLibrary":[{"id":"old","category":"tts","model":"archived"}]}"#;
    db.conn()
        .unwrap()
        .execute(
            "INSERT OR REPLACE INTO dispatcher_settings (id, settings_json) VALUES ('default', ?1)",
            [raw],
        )
        .unwrap();
    let settings = db.get_settings_v2().unwrap();
    db.save_settings_v2(&settings).unwrap();
    let stored = stored_json(&db);
    assert!(stored.get("theme").is_none());
    assert!(stored["shared"].get("ttsModelConfigs").is_none());
    assert!(stored["chat"].get("summaryModelConfigs").is_none());
    assert_eq!(stored["modelLibrary"][0]["model"], "archived");
    assert_eq!(stored["chat"]["allowedTools"][0], "@business:none");
}

#[test]
fn image_tools_use_a_single_binding_for_endpoint_model_and_key() {
    let mut shared = AhaSharedModels {
        image_model_configs: vec![DispatcherModelConfig {
            model: "generate".into(),
            url: "https://generate.example".into(),
            api_key: "first".into(),
            ..Default::default()
        }],
        ..Default::default()
    };
    assert_eq!(
        shared.image_model("edit_image"),
        shared.image_model("generate_image")
    );
    let edit = DispatcherModelConfig {
        model: "edit".into(),
        url: "https://edit.example".into(),
        api_key: "second".into(),
        ..Default::default()
    };
    shared.image_edit_model_configs.push(edit.clone());
    assert_eq!(shared.image_model("edit_image"), Some(&edit));
    assert_eq!(
        shared.image_model("generate_image").unwrap().model,
        "generate"
    );
    assert!(shared.image_model("fetch_image").is_none());
    shared.image_edit_model_configs[0] = DispatcherModelConfig {
        library_id: "disabled".into(),
        ..Default::default()
    };
    assert!(shared.image_model("edit_image").unwrap().api_key.is_empty());
}
