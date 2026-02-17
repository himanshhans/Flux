"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EyeIcon, CodeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
} from "@/components/ui/resizable";
import { motion } from "framer-motion";
import { Suspense, useState } from "react";
import { Fragment } from "@/generated/prisma/browser";
import { MessagesContainer } from "../components/messages-container";
import { ProjectHeader } from "../components/project-header";
import { FragmentWeb } from "../components/fragment-web";
import { FileExplorer } from "@/components/file-explorer";
import { UserControl } from "@/components/user-control";
import { ErrorBoundary } from "react-error-boundary";

interface Props{
    projectId: string;
};

export const ProjectView = ({ projectId }: Props) => {
    const [activeFragment, setActiveFragment] = useState<Fragment | null>(null);
    const [tabState, setTebState] =useState<"preview" | "code">("preview");

    return (
        <div className="h-screen">
            <ResizablePanelGroup direction="horizontal">
                <ResizablePanel
                    defaultSize={35}
                    minSize={20}
                    className="flex flex-col min-h-0"
                >
                    <ErrorBoundary fallback={<p>Project header error</p>}>
                        <Suspense fallback={<p>Loading Project...</p>}>
                            <ProjectHeader projectId={projectId} />
                        </Suspense>
                    </ErrorBoundary>
                    <ErrorBoundary fallback={<p>Messages container error</p>}>
                        <Suspense fallback={<p>Loading Messages...</p>}>
                        <MessagesContainer 
                            projectId={projectId}
                            activeFragment={activeFragment}
                            setActiveFragment={setActiveFragment}
                            />
                        </Suspense>
                    </ErrorBoundary>
                </ResizablePanel>
                <ResizableHandle withHandle />
                <ResizablePanel
                    defaultSize={65}
                    minSize={50}
                >
                    <Tabs 
                className="h-full flex flex-col" 
                value={tabState}
                onValueChange={(value) => setTebState(value as "preview" | "code")}
            >
                <div className="w-full flex items-center p-2 border-b gap-x-2 bg-background">
                    {/* The Track (Gray background) */}
                    <TabsList className="relative h-9 p-1 bg-muted rounded-lg border-none">

                        <TabsTrigger 
                            value="preview" 
                            className="relative z-10 flex items-center gap-x-2 px-3 h-full rounded-md data-[state=active]:bg-transparent data-[state=active]:shadow-none transition-colors"
                        >
                            <EyeIcon className="w-4 h-4" /> 
                            <span className="text-sm font-medium">Demo</span>
                            {tabState === "preview" && (
                                <motion.div
                                    layoutId="active-pill"
                                    className="absolute inset-0 bg-background rounded-md shadow-sm border border-border"
                                    style={{ zIndex: -1 }}
                                    transition={{ type: "spring", bounce: 0.15, duration: 0.5 }}
                                />
                            )}
                        </TabsTrigger>

                        {/* CODE TAB */}
                        <TabsTrigger 
                            value="code" 
                            className="relative z-10 flex items-center gap-x-2 px-3 h-full rounded-md data-[state=active]:bg-transparent data-[state=active]:shadow-none transition-colors"
                        >
                            <CodeIcon className="w-4 h-4" /> 
                            <span className="text-sm font-medium">Code</span>
                            {tabState === "code" && (
                                <motion.div
                                    layoutId="active-pill"
                                    className="absolute inset-0 bg-background rounded-md shadow-sm border border-border"
                                    style={{ zIndex: -1 }}
                                    transition={{ type: "spring", bounce: 0.15, duration: 0.5 }}
                                />
                            )}
                        </TabsTrigger>
                    </TabsList>
                    <div className="ml-auto flex items-center gap-x-2">
                        <Button asChild size="sm" variant="tertiary" className="rounded-full shadow-sm">
                        </Button>
                        <UserControl />
                    </div>
                </div>

                <TabsContent value="preview" className="flex-1 mt-0 focus-visible:outline-none">
                    {!!activeFragment && <FragmentWeb data={activeFragment}/>}
                </TabsContent>
                <TabsContent value="code" className="flex-1 mt-0 p-4 focus-visible:outline-none min-h-0">
                    {!!activeFragment?.files && (
                        <FileExplorer 
                            files={activeFragment.files as { [path: string]: string }}
                        />
                    )}
                </TabsContent>
            </Tabs>
                </ResizablePanel>
            </ResizablePanelGroup>
        </div>
    )
};