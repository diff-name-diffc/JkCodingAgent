use super::{
    check_file, check_hash, check_ref,
    diffs::{diff, DiffTarget},
    mutations::stage,
    queries::{branches, files, log, status},
    Repository,
};
use crate::test_util::TempDirGuard;

async fn init() -> (TempDirGuard, Repository) {
    let root = TempDirGuard::new("git-project");
    let repo = Repository(root.path().canonicalize().unwrap());
    repo.run(&["init", "-q", "-b", "main"]).await.unwrap();
    repo.run(&["config", "user.name", "Local Test"])
        .await
        .unwrap();
    repo.run(&["config", "user.email", "local@example.invalid"])
        .await
        .unwrap();
    repo.run(&["config", "commit.gpgSign", "false"])
        .await
        .unwrap();
    repo.run(&["config", "core.hooksPath", ".git/disabled-hooks"])
        .await
        .unwrap();
    (root, repo)
}

fn working(path: &str) -> DiffTarget {
    DiffTarget::File {
        file_path: path.to_string(),
        staged: false,
    }
}

#[test]
fn only_accepts_explicit_project_paths_hashes_and_branches() {
    for path in ["", "..", "/absolute", "../a", "a/../b", "."] {
        assert!(check_file(path).is_err())
    }
    assert!(check_file("src/[a] b.rs").is_ok());
    for name in ["--help", "", "a..b", "a:b"] {
        assert!(check_ref(name).is_err())
    }
    assert!(check_ref("feature/分支-1").is_ok());
    for id in ["", "HEAD", "--all", &"w".repeat(40)] {
        assert!(check_hash(id).is_err())
    }
    assert!(check_hash(&"a".repeat(64)).is_ok());
}

#[tokio::test]
async fn status_and_diff_preserve_literal_names_and_both_columns() {
    let (root, repo) = init().await;
    let path = "带 空格 -> [a].txt";
    let selected = vec![path.to_string()];
    assert!(log(&repo, 50, 0, None, "").await.unwrap().is_empty());
    std::fs::write(root.path().join(path), "first\n").unwrap();
    assert!(stage(&repo, &[], false).await.is_err());
    let changes = status(&repo).await.unwrap();
    assert_eq!(changes[0].path, path);
    assert_eq!(changes[0].status, "?");
    assert!(diff(&repo, working(path)).await.unwrap().contains("+first"));
    stage(&repo, &selected, false).await.unwrap();
    assert!(diff(&repo, working(path)).await.unwrap().is_empty());
    stage(&repo, &selected, true).await.unwrap();
    assert_eq!(status(&repo).await.unwrap()[0].status, "?");
    stage(&repo, &selected, false).await.unwrap();
    std::fs::write(root.path().join(path), "second\n").unwrap();
    let changes = status(&repo).await.unwrap();
    assert_eq!(changes.len(), 2);
    assert!(changes[0].staged);
    assert!(!changes[1].staged);
    assert!(diff(&repo, working(path))
        .await
        .unwrap()
        .contains("+second"));
    let cached = DiffTarget::File {
        file_path: path.into(),
        staged: true,
    };
    assert!(diff(&repo, cached).await.unwrap().contains("+first"));
}

#[tokio::test]
async fn history_preserves_renames_paging_dates_and_literal_search() {
    let (root, repo) = init().await;
    let new = "new -> name.txt";
    std::fs::write(root.path().join("original"), "111\n222\n333\n").unwrap();
    stage(&repo, &["original".into()], false).await.unwrap();
    repo.run(&["commit", "-qm", "first [match]"]).await.unwrap();
    let list = branches(&repo).await.unwrap();
    assert!(list[0].current);
    assert_eq!(list[0].name, "main");
    repo.run(&["mv", "original", new]).await.unwrap();
    let changes = status(&repo).await.unwrap();
    assert_eq!(changes[0].path, new);
    assert_eq!(changes[0].origin_path.as_deref(), Some("original"));
    std::fs::write(root.path().join("a\tb"), b"\0\x01").unwrap();
    stage(&repo, &["a\tb".into()], false).await.unwrap();
    repo.run(&["commit", "-qm", "rename"]).await.unwrap();
    let first = log(&repo, 1, 1, Some("main"), "").await.unwrap().remove(0);
    assert_eq!(first.message, "first [match]");
    assert!(first.date.contains('T'));
    assert_eq!(files(&repo, &first.hash).await.unwrap()[0].additions, 3);
    assert_eq!(log(&repo, 50, 0, None, "[match]").await.unwrap().len(), 1);
    let last = log(&repo, 1, 0, None, "").await.unwrap().remove(0);
    let paths = files(&repo, &last.hash).await.unwrap();
    assert_eq!(paths.len(), 2);
    assert!(paths.iter().any(|f| f.path == new && f.status == "R"));
    assert!(paths.iter().any(|f| f.path == "a\tb" && f.status == "A"));
    assert!(diff(&repo, DiffTarget::Commit { hash: last.hash })
        .await
        .unwrap()
        .contains("rename to"));
}

#[tokio::test]
async fn non_repository_never_looks_clean() {
    let root = TempDirGuard::new("plain-project");
    let repo = Repository(root.path().canonicalize().unwrap());
    assert!(branches(&repo).await.unwrap().is_empty());
    assert!(status(&repo).await.is_err());
}
