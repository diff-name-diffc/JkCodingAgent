import { useState } from "react";
import { useAhaSettings } from "./use-aha-settings";
import { Section } from "./Section";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { ToolsTab } from "./tools/ToolsTab";
import { ChatCategoryToolsTab } from "./tools/ChatCategoryToolsTab";
import { ToolTimeoutsSection } from "./tools/ToolTimeoutsSection";

type ToolsPageTab = "project" | "chat";

export function ToolsPage() {
  const store = useAhaSettings();
  const [tab, setTab] = useState<ToolsPageTab>("chat");

  if (store.loading || !store.settings) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground" role="status">
        正在加载工具配置…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ToolTimeoutsSection />

      <Tabs value={tab} onValueChange={(value) => setTab(value as ToolsPageTab)}>
        <TabsList className="flex h-auto w-fit flex-wrap gap-1 rounded-lg bg-muted p-1">
          <TabsTrigger value="chat" className="h-7 px-3 text-xs data-[state=active]:font-semibold">
            聊天分类
          </TabsTrigger>
          <TabsTrigger
            value="project"
            className="h-7 px-3 text-xs data-[state=active]:font-semibold"
          >
            项目助手
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "project" ? (
        <Section
          title="项目运行时能力"
          description="项目会话可使用的业务工具（SSH、交互终端、日志快照、浏览器与图片）；未勾选时使用默认工具集。"
        >
          <ToolsTab
            context="project"
            allowedTools={store.settings.project.allowedTools}
            hideHeader
            onChange={(next) =>
              store.updateSettings((prev) => ({
                ...prev,
                project: { ...prev.project, allowedTools: next },
              }))
            }
          />
        </Section>
      ) : (
        <Section
          title="聊天分类工具"
          description="按聊天分类配置共享工程目录、可用工具与系统提示词。"
        >
          <ChatCategoryToolsTab
            configs={store.chatCategoryConfigs}
            activeCategoryId={store.activeChatCategoryId}
            onActiveCategoryChange={store.setActiveChatCategoryId}
            onReload={() => {
              store.reloadChatCategoryConfigs().catch((error) => {
                console.error(error);
              });
            }}
            onChange={(categoryId, patch) =>
              store.updateChatCategoryConfigs((configs) =>
                configs.map((config) =>
                  config.categoryId === categoryId
                    ? { ...config, ...(typeof patch === "function" ? patch(config) : patch) }
                    : config,
                ),
              )
            }
          />
        </Section>
      )}
    </div>
  );
}
