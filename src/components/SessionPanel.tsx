import { useState } from "react";
import { PanelLeftClose, Plus } from "lucide-react";
import {
  useSessionPages,
  useSessionSearch,
  type SessionController,
} from "../hooks/use-session-queries";
import { useChatCategoriesQuery } from "../hooks/use-chat-queries";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { SearchField } from "./ui/search-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { BranchPicker } from "./git/BranchPicker";
import { SessionRows } from "./layout/SessionRows";

export function SessionPanel({
  controller,
  onCollapse,
}: {
  controller: SessionController;
  onCollapse?: () => void;
}) {
  const { project, active, creating, start } = controller;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const categories = useChatCategoriesQuery(!project);
  const category = categories.data?.find((item) => item.id === filter);
  const searching = Boolean(query.trim());
  const scoped = useSessionPages(undefined, category?.id, !!category && !searching);
  const list = category ? scoped : controller.list;
  const search = useSessionSearch(query, project?.id);
  const result = searching ? search : list;
  const rows =
    searching && category
      ? result.data?.filter((row) => row.category === category.id)
      : result.data;
  const label = project ? "新会话" : "新对话";

  return (
    <aside
      className="flex h-full min-h-0 min-w-0 flex-col bg-sidebar backdrop-blur-glass backdrop-saturate-150"
      aria-label={project ? "项目会话" : "会话侧边栏"}
    >
      <div className="shrink-0 space-y-3 px-3 pt-3">
        <div className="flex items-center gap-1.5">
          <Button
            className="h-control-lg min-w-0 flex-1"
            disabled={creating}
            onClick={() => {
              setFilter("");
              setQuery("");
              start();
            }}
          >
            <Plus aria-hidden />
            {label}
          </Button>
          {onCollapse && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onCollapse}
              aria-label="收起侧边栏"
              title="收起侧边栏"
            >
              <PanelLeftClose aria-hidden />
            </Button>
          )}
        </div>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="搜索会话"
          className="border-border"
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            const row = event.currentTarget
              .closest("aside")
              ?.querySelector<HTMLButtonElement>("[data-sidebar-session-row]");
            if (row) {
              event.preventDefault();
              row.focus();
            }
          }}
        />
        {project && <BranchPicker projectPath={project.path} />}
      </div>
      <div className="flex min-h-11 shrink-0 items-center justify-between gap-2 px-4 pt-1 text-xs text-muted-foreground">
        {project ? (
          <span>{searching ? "搜索结果" : "最近会话"}</span>
        ) : (
          <Select
            value={category?.id ?? "all"}
            onValueChange={(value) => setFilter(value === "all" ? "" : value)}
          >
            <SelectTrigger
              aria-label="筛选聊天分类"
              className="h-control-md w-auto min-w-0 gap-1.5 border-0 bg-transparent px-0 text-xs font-medium text-foreground-secondary shadow-none [&>span]:truncate"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分类</SelectItem>
              {categories.data?.map((category) => (
                <SelectItem value={category.id} key={category.id}>
                  {category.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {rows && (
          <span className="tabular-nums">
            {rows.length}
            {!searching && list.hasNextPage ? "+" : ""}
          </span>
        )}
      </div>
      {categories.error && !project && (
        <p role="alert" className="px-4 text-xs text-destructive">
          分类读取失败，{String(categories.error)}
        </p>
      )}
      {result.isPending ? (
        <p className="p-4 text-xs text-muted-foreground" role="status">
          {searching ? "正在搜索…" : "正在加载会话…"}
        </p>
      ) : result.isError && !rows?.length ? (
        <EmptyState
          title={searching ? "搜索失败" : "会话加载失败"}
          description={String(result.error)}
          action={
            <Button size="sm" variant="outline" onClick={() => void result.refetch()}>
              重试
            </Button>
          }
        />
      ) : !rows?.length ? (
        <EmptyState
          className="px-3 py-6"
          title={searching ? "没有匹配的会话" : "暂无会话"}
          description={
            searching ? "试试其他关键词" : category ? "可在该分类下开始对话。" : undefined
          }
          action={
            category &&
            !searching && (
              <Button size="sm" variant="outline" onClick={() => start(category.id)}>
                在此分类新建
              </Button>
            )
          }
        />
      ) : (
        <SessionRows
          key={category?.id}
          rows={rows}
          categories={project ? undefined : categories.data}
          query={query}
          activeId={active?.id}
          select={controller.select}
          remove={controller.remove}
          move={controller.move}
        >
          {!searching && list.hasNextPage && (
            <Button
              className="my-2 w-full"
              size="sm"
              variant="ghost"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage
                ? "加载中…"
                : list.isFetchNextPageError
                  ? "加载失败，重试"
                  : "加载更早的会话"}
            </Button>
          )}
        </SessionRows>
      )}
    </aside>
  );
}
