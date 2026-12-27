import { useAhaSettings } from "./use-aha-settings";
import { Section } from "./Section";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { ToolsTab } from "./tools/ToolsTab";
import { ChatCategoryToolsTab } from "./tools/ChatCategoryToolsTab";
import { ToolTimeoutsSection } from "./tools/ToolTimeoutsSection";
import { toast } from "../Toast";

export function ToolsPage() {
  const store = useAhaSettings();
  if (!store.settings) {
    return (
      <p role="alert" className="text-xs text-destructive">
        无法读取工具配置，请重新加载设置。
      </p>
    );
  }

  return (
    <Tabs defaultValue="chat">
      <TabsList
        aria-label="工具设置范围"
        className="grid h-auto w-full grid-cols-3 sm:inline-flex sm:w-fit"
      >
        <TabsTrigger value="chat" className="h-control-md px-1 sm:px-4">
          聊天分类
        </TabsTrigger>
        <TabsTrigger value="project" className="h-control-md px-1 sm:px-4">
          项目助手
        </TabsTrigger>
        <TabsTrigger value="timeouts" className="h-control-md px-1 sm:px-4">
          图片超时
        </TabsTrigger>
      </TabsList>
      <TabsContent value="chat" className="mt-5">
        <ChatCategoryToolsTab
          configs={store.chatCategoryConfigs}
          activeCategoryId={store.activeChatCategoryId}
          onActiveCategoryChange={store.setActiveChatCategoryId}
          onReload={() => {
            store
              .reloadChatCategoryConfigs()
              .catch((error) => toast.error(`刷新分类失败：${String(error)}`));
          }}
          onChange={(categoryId, patch) =>
            store.updateChatCategoryConfigs((configs) =>
              configs.map((config) =>
                config.categoryId === categoryId ? { ...config, ...patch } : config,
              ),
            )
          }
        />
      </TabsContent>
      <TabsContent value="project" className="mt-5">
        <Section
          title="项目助手"
          description="适用于所有项目。外部 MCP 工具按全局和项目的服务器配置启用。"
        >
          <ToolsTab
            context="project"
            allowedTools={store.settings.project.allowedTools}
            onChange={(next) =>
              store.updateSettings((prev) => ({
                ...prev,
                project: { ...prev.project, allowedTools: next },
              }))
            }
          />
        </Section>
      </TabsContent>
      <TabsContent value="timeouts" className="mt-5">
        <ToolTimeoutsSection />
      </TabsContent>
    </Tabs>
  );
}
