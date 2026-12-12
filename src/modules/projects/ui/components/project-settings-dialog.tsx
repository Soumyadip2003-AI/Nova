"use client";

import { useEffect, useState } from "react";
import { BlocksIcon, DatabaseIcon, KeyRoundIcon, UsersIcon } from "lucide-react";
import type { ProjectAccessRole } from "@/lib/project-access";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProjectTeamPanel } from "./project-team-panel";
import { ProjectBackendPanel } from "./project-backend-panel";
import { ProjectSecretsPanel } from "./project-secrets-panel";
import { ProjectExtensionsPanel } from "./project-extensions-panel";

export type ProjectSettingsTab = "team" | "backend" | "secrets" | "extensions";

export interface ProjectSettingsDialogProps {
    projectId: string;
    projectName: string;
    role: ProjectAccessRole;
    open: boolean;
    initialTab?: ProjectSettingsTab;
    onOpenChange: (open: boolean) => void;
}

const tabTriggerClass =
    "h-8 flex-1 gap-1.5 rounded-full border-0 px-2.5 text-xs font-medium text-muted-foreground shadow-none sm:gap-1.5 sm:px-3 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_3px_rgba(11,27,51,.14)]";

export function ProjectSettingsDialog({
    projectId,
    projectName,
    role,
    open,
    initialTab = "team",
    onOpenChange,
}: ProjectSettingsDialogProps) {
    const isOwner = role === "OWNER";
    const [activeTab, setActiveTab] = useState<ProjectSettingsTab>(initialTab);

    useEffect(() => {
        if (open) {
            setActiveTab(initialTab);
        }
    }, [open, initialTab]);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[85vh] overflow-y-auto rounded-2xl border border-border sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle className="text-lg font-bold tracking-[-0.02em]">
                        Project settings
                    </DialogTitle>
                    <DialogDescription className="truncate text-sm text-muted-foreground">
                        {projectName}
                    </DialogDescription>
                </DialogHeader>

                {isOwner ? (
                    <Tabs
                        value={activeTab}
                        onValueChange={(v) => setActiveTab(v as ProjectSettingsTab)}
                        className="mt-2 min-w-0 space-y-4"
                    >
                        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-2xl bg-muted p-1 sm:grid-cols-4 sm:rounded-full">
                            <TabsTrigger value="team" className={tabTriggerClass}>
                                <UsersIcon className="size-3.5" aria-hidden />
                                Team
                            </TabsTrigger>
                            <TabsTrigger value="backend" className={tabTriggerClass}>
                                <DatabaseIcon className="size-3.5" aria-hidden />
                                Backend
                            </TabsTrigger>
                            <TabsTrigger value="secrets" className={tabTriggerClass}>
                                <KeyRoundIcon className="size-3.5" aria-hidden />
                                Secrets
                            </TabsTrigger>
                            <TabsTrigger value="extensions" className={tabTriggerClass}>
                                <BlocksIcon className="size-3.5" aria-hidden />
                                Skills & MCP
                            </TabsTrigger>
                        </TabsList>

                        <TabsContent value="team" className="m-0 min-w-0">
                            <ProjectTeamPanel projectId={projectId} role={role} />
                        </TabsContent>

                        <TabsContent value="backend" className="m-0 min-w-0">
                            <ProjectBackendPanel projectId={projectId} />
                        </TabsContent>

                        <TabsContent value="secrets" className="m-0 min-w-0">
                            <ProjectSecretsPanel projectId={projectId} />
                        </TabsContent>

                        <TabsContent value="extensions" className="m-0 min-w-0">
                            <ProjectExtensionsPanel projectId={projectId} />
                        </TabsContent>
                    </Tabs>
                ) : (
                    <div className="mt-2">
                        <ProjectTeamPanel projectId={projectId} role={role} />
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
