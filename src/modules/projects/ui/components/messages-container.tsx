import { useTRPC } from "@/trpc/client";
import { useSuspenseQuery} from "@tanstack/react-query";
import { MessageCard } from "./message-card";
import { MessageForm } from "./message-form";
import { useRef, useEffect } from "react";
import { Fragment } from "@/generated/prisma/browser";
import { MessageLoading } from "./message-loading";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";

interface Props{
    projectId: string;
    activeFragment: Fragment | null;
    setActiveFragment: (fragment: Fragment | null) => void;
};

export const MessagesContainer = ({ projectId, activeFragment, setActiveFragment }: Props) => {
    const trpc = useTRPC();
    const queryClient = useQueryClient();
    const bottomRef = useRef<HTMLDivElement>(null);
    const lastAssistantMessageIdRef = useRef<string | null>(null);

    const rerunMessage = useMutation(trpc.messages.create.mutationOptions({
        onSuccess: async () => {
            await queryClient.invalidateQueries(
                trpc.messages.getMany.queryOptions({ projectId }),
            );
        },
        onError: (error) => {
            toast.error(error.message);
        },
    }));

    const { data: messages } = useSuspenseQuery(trpc.messages.getMany.queryOptions({
        projectId: projectId,
    }, {
        refetchInterval: 2000,
    }));

    useEffect(() => {
        const lastAssistantMessage = messages.findLast(
            (messages) => messages.role === "ASSISTANT"
        );

        if (
            lastAssistantMessage?.fragment &&
            lastAssistantMessage.id !== lastAssistantMessageIdRef.current
        ) {
            setActiveFragment(lastAssistantMessage.fragment);
            lastAssistantMessageIdRef.current = lastAssistantMessage.id;
        }
    }, [messages, setActiveFragment]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView();
    }, [messages.length]);

    const lastMessage = messages[messages.length - 1];
    const isLastMessageUser = lastMessage?.role === "USER";

    const onRerun = async (
        content: string,
        attachments: {
            type: "IMAGE" | "FIGMA" | "PDF" | "TEXT";
            url: string;
            name: string | null;
            mimeType: string | null;
            size: number | null;
        }[],
    ) => {
        await rerunMessage.mutateAsync({
            projectId,
            value: content,
            attachments: attachments.map((attachment) => ({
                type: attachment.type,
                url: attachment.url,
                name: attachment.name ?? undefined,
                mimeType: attachment.mimeType ?? undefined,
                size: attachment.size ?? undefined,
            })),
        });
    };

    return (
        <div className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 min-h-0 overflow-y-auto">
                <div className="pt-2 pr-1">
                    {messages.map((message, index) => {
                        const previousUserMessage = messages
                            .slice(0, index)
                            .findLast((item) => item.role === "USER");

                        const rerunPayload = message.role === "USER"
                            ? {
                                content: message.content,
                                attachments: message.attachments,
                            }
                            : message.type === "ERROR" && previousUserMessage
                                ? {
                                    content: previousUserMessage.content,
                                    attachments: previousUserMessage.attachments,
                                }
                                : null;

                        return (
                            <MessageCard
                                key={message.id}
                                content={message.content}
                                role={message.role}
                                fragment={message.fragment}
                                attachments={message.attachments}
                                createdAt={message.createdAt}
                                isActiveFragment={activeFragment?.id === message.fragment?.id}
                                onFragmentClick={() => setActiveFragment(message.fragment)}
                                type={message.type}
                                onRerun={rerunPayload
                                    ? () => onRerun(rerunPayload.content, rerunPayload.attachments)
                                    : undefined}
                                isRerunPending={rerunMessage.isPending}
                            />
                        );
                    })}
                    {isLastMessageUser && <MessageLoading />}
                    <div ref={bottomRef} />
                </div>
            </div>
            <div className="relative p-3 pt-1">
                <div className="absolute -top-6 left-0 right-0 h-6 bg-linear-to-b from-transparent to-background/70 pointer-events-none" />
                <MessageForm projectId={projectId} />
            </div>
        </div>
    );
};
