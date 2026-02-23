import { Fragment } from "@/generated/prisma/browser";
import { MessageRole, MessageType } from "@/generated/prisma/enums";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { useEffect, useState } from "react";
import Image from "next/image"; 
import { Code2Icon, ChevronRightIcon, FileTextIcon, Link2Icon, RotateCcwIcon } from "lucide-react";

interface UserMessageProps {
    content: string;
    attachments: {
        id: string;
        type: "IMAGE" | "FIGMA" | "PDF" | "TEXT";
        url: string;
        name: string | null;
    }[];
    onRerun?: () => void;
    isRerunPending: boolean;
}

const UserMessage = ({ content, attachments, onRerun, isRerunPending }: UserMessageProps) => {
    const hasContent = content.trim().length > 0;
    const hasAttachments = attachments.length > 0;

    return (
        <div className="flex justify-end pb-4 pr-2 pl-10">
            <Card className="rounded-lg bg-muted p-3 shadow-none border-none max-w-[80%] wrap-break-word space-y-3">
                {hasContent && <p>{content}</p>}
                {hasAttachments && (
                    <div className="flex flex-wrap gap-2">
                        {attachments.map((attachment) => (
                            <div
                                key={attachment.id}
                                className="rounded-md border bg-background p-2 max-w-72"
                            >
                                {attachment.type === "IMAGE" ? (
                                    <div className="space-y-2">
                                        <Image
                                            src={attachment.url}
                                            alt={attachment.name ?? "Attached reference image"}
                                            width={288}
                                            height={224}
                                            unoptimized
                                            className="max-h-56 w-full rounded object-cover border"
                                        />
                                        <p className="truncate text-xs text-muted-foreground">
                                            {attachment.name ?? "Image reference"}
                                        </p>
                                    </div>
                                ) : attachment.type === "FIGMA" ? (
                                    <a
                                        href={attachment.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 text-sm text-primary hover:underline break-all"
                                    >
                                        <Link2Icon className="size-4" />
                                        {attachment.url}
                                    </a>
                                ) : (
                                    <a
                                        href={attachment.url}
                                        download={attachment.name ?? undefined}
                                        className="inline-flex items-center gap-2 text-sm text-primary hover:underline break-all"
                                    >
                                        <FileTextIcon className="size-4" />
                                        {attachment.name ?? (attachment.type === "PDF" ? "PDF file" : "Text file")}
                                    </a>
                                )}
                            </div>
                        ))}
                    </div>
                )}
                {!!onRerun && (
                    <div className="flex justify-end">
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={onRerun}
                            disabled={isRerunPending}
                        >
                            <RotateCcwIcon className="size-3.5" />
                            Rerun
                        </Button>
                    </div>
                )}
            </Card>
        </div>
    )
}

interface FragmentCardProps {
    fragment: Fragment;
    isActiveFragment: boolean;
    onFragmentClick: (fragment: Fragment) => void;
};

const FragmentCard = ({
    fragment,
    isActiveFragment,
    onFragmentClick,
}: FragmentCardProps) => {
    return (
        <button
            className={cn(
                "flex items-start text-start gap-2 border rounded-lg bg-muted w-fit p-3 hover:bg-secondary transition-colors",
                isActiveFragment &&
                    "bg-primary text-primary-foreground border-primary hover:bg-primary",
            )}
            onClick={() => onFragmentClick(fragment)}
        >
            <Code2Icon className="size-4 mt-0.5" />
            <div className="flex flex-col flex-1">
                <span className="text-sm font-medium line-clamp-1">
                    {fragment.title}
                </span>
                <span className="text-sm">Prview</span>
            </div>
            <div className="flex itmes-center justify-center mt-0.5">
                <ChevronRightIcon className="size-4"/>
            </div>
        </button>
    );
};

interface AssistantMessageProps {
    content: string;
    fragment: Fragment | null;
    createdAt: Date;
    isActiveFragment: boolean;
    onFragmentClick: (fragment: Fragment) => void;
    type: MessageType;
    onRerun?: () => void;
    isRerunPending: boolean;
};

const AssistantMessageTimestamp = ({ createdAt }: { createdAt: Date }) => {
    const [isMounted, setIsMounted] = useState(false);

    useEffect(() => {
        setIsMounted(true);
    }, []);

    if (!isMounted) {
        return null;
    }

    return (
        <span className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
            {format(createdAt, "HH:mm 'on' MMM dd, yy")}
        </span>
    );
};

const AssistantMessage = ({
    content,
    fragment,
    createdAt,
    isActiveFragment,
    onFragmentClick,
    type,
    onRerun,
    isRerunPending,
}: AssistantMessageProps) => {
    return(
        <div className={cn(
            "flex flex-col group px-2 pb-4",
            type === "ERROR" && "text-red-700 dark:text-red-500",
        )}>
            <div className="flex items-center gap-2 pl-2 mb-2">                
                <Image
                    src="/logo.svg"
                    alt = "Weave"
                    width={18}
                    height={18}
                    className="shrink-0"
                />
                <span className="text-sm font-medium">Weave</span>
                <AssistantMessageTimestamp createdAt={createdAt} />
            </div>
            <div className="pl-8.5 flex flex-col gap-y-4">
                <span>{content}</span>
                {fragment && type === "RESULT" && (
                    <FragmentCard 
                        fragment={fragment}
                        isActiveFragment={isActiveFragment}
                        onFragmentClick={onFragmentClick}
                    />
                )}
                {type === "ERROR" && !!onRerun && (
                    <div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs text-foreground"
                            onClick={onRerun}
                            disabled={isRerunPending}
                        >
                            <RotateCcwIcon className="size-3.5" />
                            Rerun Prompt
                        </Button>
                    </div>
                )}
            </div>
        </div>
    )
};

interface MessageCardProps {
    content: string;
    role: MessageRole;
    fragment: Fragment | null;
    attachments: {
        id: string;
        type: "IMAGE" | "FIGMA" | "PDF" | "TEXT";
        url: string;
        name: string | null;
    }[];
    createdAt: Date;
    isActiveFragment: boolean;
    onFragmentClick: (fragment: Fragment) => void;
    type: MessageType;
    onRerun?: () => void;
    isRerunPending: boolean;
};

export const MessageCard = ({
    content,
    role,
    fragment,
    attachments,
    createdAt,
    isActiveFragment,
    onFragmentClick,
    type,
    onRerun,
    isRerunPending,
}: MessageCardProps) => {
    if (role === "ASSISTANT") {
        return (
            <AssistantMessage 
                content={content}
                fragment={fragment}
                createdAt={createdAt}
                isActiveFragment={isActiveFragment}
                onFragmentClick={onFragmentClick}
                type={type}
                onRerun={onRerun}
                isRerunPending={isRerunPending}
            />
        )
    }

    return (
        <UserMessage
            content={content}
            attachments={attachments}
            onRerun={onRerun}
            isRerunPending={isRerunPending}
        />
    );
};
