"use client";
import { z } from "zod";
import { toast } from "sonner";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useForm } from "react-hook-form";
import { useClerk } from "@clerk/nextjs";
import { zodResolver } from "@hookform/resolvers/zod";
import Textareaautosize from "react-textarea-autosize";
import {
    ArrowUpIcon,
    FileTextIcon,
    ImagePlusIcon,
    Link2Icon,
    Loader2Icon,
    XIcon,
} from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Image from "next/image";

import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";
import { Button } from "@/components/ui/button";
import { Form, FormField } from "@/components/ui/form";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    AGENT_MODE_OPTIONS,
    CODING_PROVIDER_OPTIONS,
    DEFAULT_CODING_PROVIDER,
    DEFAULT_AGENT_MODE,
    MAX_ATTACHMENTS,
    MAX_DOCUMENT_ATTACHMENT_SIZE_BYTES,
    MAX_IMAGE_ATTACHMENT_SIZE_BYTES,
    MAX_MESSAGE_LENGTH,
    agentModeSchema,
    codingProviderSchema,
    detectCloneMode,
    type MessageAttachmentInput,
} from "@/modules/messages/shared";

import { PROJECT_TEMPLATES } from "../../constants";

const formSchema = z.object({
    value: z.string()
        .max(MAX_MESSAGE_LENGTH, { message: "Value is too long" }),
    mode: agentModeSchema,
    codingProvider: codingProviderSchema,
})

export const ProjectForm = () => {
    const router = useRouter();
    const trpc = useTRPC();
    const clerk = useClerk();
    const imageInputRef = useRef<HTMLInputElement>(null);
    const documentInputRef = useRef<HTMLInputElement>(null);
    const queryClient = useQueryClient();
    const form = useForm<z.infer<typeof formSchema>>({
        resolver: zodResolver(formSchema),
        mode: "onChange",
        defaultValues: {
            value: "",
            mode: DEFAULT_AGENT_MODE,
            codingProvider: DEFAULT_CODING_PROVIDER,
        },
    });

    const [attachments, setAttachments] = useState<MessageAttachmentInput[]>([]);
    const [figmaUrl, setFigmaUrl] = useState("");
    const [isModeManuallySet, setIsModeManuallySet] = useState(false);
    
    const createProject = useMutation(trpc.projects.create.mutationOptions({
        onSuccess: (data) => {
            form.reset({
                value: "",
                mode: DEFAULT_AGENT_MODE,
                codingProvider: DEFAULT_CODING_PROVIDER,
            });
            setAttachments([]);
            setFigmaUrl("");
            setIsModeManuallySet(false);
            queryClient.invalidateQueries(
                trpc.projects.getMany.queryOptions(),
            );
            router.push(`/projects/${data.id}`)
            // TODO: Invalidate usage status
        },
        onError: (error) => {
            toast.error(error.message);
            
            if(error.data?.code === "UNAUTHORIZED") {
                clerk.openSignIn();
            }
            // TODO: Redirect to pricing page if specific error
        }
    }));
    
    const onSubmit = async (values:z.infer<typeof formSchema>) => {
        await createProject.mutateAsync({
            value: values.value.trim(),
            attachments,
            mode: isModeManuallySet ? values.mode : undefined,
            codingProvider: values.codingProvider,
        });
    };

    const readAsDataUrl = (file: File) => {
        return new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result === "string") {
                    resolve(reader.result);
                    return;
                }
                reject(new Error("Failed to read file"));
            };
            reader.onerror = () => reject(new Error("Failed to read file"));
            reader.readAsDataURL(file);
        });
    };

    const getDocumentType = (file: File): "PDF" | "TEXT" | null => {
        const mimeType = (file.type ?? "").toLowerCase();
        const fileName = file.name.toLowerCase();

        if (mimeType === "application/pdf" || fileName.endsWith(".pdf")) {
            return "PDF";
        }

        if (mimeType.startsWith("text/") || fileName.endsWith(".txt")) {
            return "TEXT";
        }

        return null;
    };

    const onImageSelect = async (event: ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (!files || files.length === 0) {
            return;
        }

        const availableSlots = MAX_ATTACHMENTS - attachments.length;
        if (availableSlots <= 0) {
            toast.error(`You can only attach up to ${MAX_ATTACHMENTS} items.`);
            event.target.value = "";
            return;
        }

        const selectedFiles = Array.from(files).slice(0, availableSlots);
        const nextAttachments: MessageAttachmentInput[] = [];

        for (const file of selectedFiles) {
            if (!file.type.startsWith("image/")) {
                toast.error(`${file.name} is not an image.`);
                continue;
            }

            if (file.size > MAX_IMAGE_ATTACHMENT_SIZE_BYTES) {
                toast.error(`${file.name} exceeds 2MB limit.`);
                continue;
            }

            try {
                const dataUrl = await readAsDataUrl(file);
                nextAttachments.push({
                    type: "IMAGE",
                    url: dataUrl,
                    name: file.name,
                    mimeType: file.type,
                    size: file.size,
                });
            } catch {
                toast.error(`Failed to attach ${file.name}.`);
            }
        }

        if (nextAttachments.length > 0) {
            setAttachments((prev) => [...prev, ...nextAttachments]);
        }

        event.target.value = "";
    };

    const onAddFigmaLink = () => {
        const trimmed = figmaUrl.trim();

        if (!trimmed) {
            return;
        }

        const isFigmaUrl = /^https?:\/\/(www\.)?figma\.com\/(file|design|proto)\//.test(trimmed);
        if (!isFigmaUrl) {
            toast.error("Enter a valid Figma file, design, or prototype URL.");
            return;
        }

        if (attachments.length >= MAX_ATTACHMENTS) {
            toast.error(`You can only attach up to ${MAX_ATTACHMENTS} items.`);
            return;
        }

        setAttachments((prev) => [
            ...prev,
            {
                type: "FIGMA",
                url: trimmed,
            },
        ]);
        setFigmaUrl("");
    };

    const onDocumentSelect = async (event: ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (!files || files.length === 0) {
            return;
        }

        const availableSlots = MAX_ATTACHMENTS - attachments.length;
        if (availableSlots <= 0) {
            toast.error(`You can only attach up to ${MAX_ATTACHMENTS} items.`);
            event.target.value = "";
            return;
        }

        const selectedFiles = Array.from(files).slice(0, availableSlots);
        const nextAttachments: MessageAttachmentInput[] = [];

        for (const file of selectedFiles) {
            const documentType = getDocumentType(file);
            if (!documentType) {
                toast.error(`${file.name} must be a PDF or TXT file.`);
                continue;
            }

            if (file.size > MAX_DOCUMENT_ATTACHMENT_SIZE_BYTES) {
                toast.error(`${file.name} exceeds 5MB limit.`);
                continue;
            }

            try {
                const dataUrl = await readAsDataUrl(file);
                nextAttachments.push({
                    type: documentType,
                    url: dataUrl,
                    name: file.name,
                    mimeType: file.type,
                    size: file.size,
                });
            } catch {
                toast.error(`Failed to attach ${file.name}.`);
            }
        }

        if (nextAttachments.length > 0) {
            setAttachments((prev) => [...prev, ...nextAttachments]);
        }

        event.target.value = "";
    };

    const removeAttachment = (index: number) => {
        setAttachments((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
    };

    const onSelect = (value: string) => {
        form.setValue("value", value, {
            shouldDirty: true,
            shouldValidate: true,
            shouldTouch: true,
        });
    };
    
    const [isFocused, setIsFocused] = useState(false);
    const isPending = createProject.isPending;
    const messageValue = form.watch("value");
    const selectedMode = form.watch("mode");
    const hasMessageText = (messageValue ?? "").trim().length > 0;
    const hasAttachments = attachments.length > 0;
    const hasContent = hasMessageText || hasAttachments;
    const isButtonDisabled = isPending || !hasContent || !form.formState.isValid;
    const isCloneModeAutoSelected = !isModeManuallySet && selectedMode === "CLONE";

    useEffect(() => {
        if (isModeManuallySet) {
            return;
        }

        const nextMode = detectCloneMode({
            value: messageValue ?? "",
            attachments,
        })
            ? "CLONE"
            : DEFAULT_AGENT_MODE;

        if (selectedMode !== nextMode) {
            form.setValue("mode", nextMode, {
                shouldDirty: false,
                shouldTouch: false,
                shouldValidate: true,
            });
        }
    }, [attachments, form, isModeManuallySet, messageValue, selectedMode]);

    return (
        <Form {...form}>
            <section className="space-y-6">
                <form 
                    onSubmit={form.handleSubmit(onSubmit)}
                    className={cn(
                        "relative border p-4 pt-1 rounded-xl bg-sidebar dark:bg-sidebar transition-all",
                        isFocused && "shadow-xs",
                    )}
                >
                    <FormField 
                        control={form.control}
                        name="value"
                        render={({ field }) => (
                            <Textareaautosize
                                {...field}
                                disabled={isPending}
                                onFocus={() => setIsFocused(true)}
                                onBlur={() => setIsFocused(false)}
                                minRows={2}
                                maxRows={8}
                                className="pt-4 resize-none border-none w-full outline-none bg-transparent"
                                placeholder="What would you like to build?"
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                                        e.preventDefault();
                                        form.handleSubmit(onSubmit)(e);
                                    }
                            }}
                        />
                    )}
                />
                <div className="flex flex-wrap items-center gap-2 pt-2">
                    <FormField
                        control={form.control}
                        name="mode"
                        render={({ field }) => (
                            <Select
                                disabled={isPending}
                                value={field.value}
                                onValueChange={(value) => {
                                    setIsModeManuallySet(true);
                                    field.onChange(value);
                                }}
                            >
                                <SelectTrigger size="sm" className="w-40">
                                    <SelectValue placeholder="Choose mode" />
                                </SelectTrigger>
                                <SelectContent>
                                    {AGENT_MODE_OPTIONS.map((option) => (
                                        <SelectItem key={option.value} value={option.value}>
                                            {option.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    />
                    <FormField
                        control={form.control}
                        name="codingProvider"
                        render={({ field }) => (
                            <Select
                                disabled={isPending}
                                value={field.value}
                                onValueChange={field.onChange}
                            >
                                <SelectTrigger size="sm" className="w-32">
                                    <SelectValue placeholder="Choose model" />
                                </SelectTrigger>
                                <SelectContent>
                                    {CODING_PROVIDER_OPTIONS.map((option) => (
                                        <SelectItem key={option.value} value={option.value}>
                                            {option.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    />
                    <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={onImageSelect}
                    />
                    <input
                        ref={documentInputRef}
                        type="file"
                        accept=".pdf,.txt,text/plain,application/pdf"
                        multiple
                        className="hidden"
                        onChange={onDocumentSelect}
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => imageInputRef.current?.click()}
                        disabled={isPending || attachments.length >= MAX_ATTACHMENTS}
                    >
                        <ImagePlusIcon className="size-4" />
                        Add Image
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => documentInputRef.current?.click()}
                        disabled={isPending || attachments.length >= MAX_ATTACHMENTS}
                    >
                        <FileTextIcon className="size-4" />
                        Add File
                    </Button>
                    <div className="flex items-center gap-2 flex-1">
                        <Input
                            value={figmaUrl}
                            onChange={(event) => setFigmaUrl(event.target.value)}
                            placeholder="Paste Figma URL"
                            disabled={isPending || attachments.length >= MAX_ATTACHMENTS}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={onAddFigmaLink}
                            disabled={isPending || attachments.length >= MAX_ATTACHMENTS}
                        >
                            <Link2Icon className="size-4" />
                            Add Link
                        </Button>
                    </div>
                    {isCloneModeAutoSelected && (
                        <p className="w-full text-xs text-muted-foreground">
                            Clone mode auto-selected from your prompt and visual references.
                        </p>
                    )}
                </div>
                {attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-3">
                        {attachments.map((attachment, index) => (
                            <div
                                key={`${attachment.type}-${attachment.url.slice(0, 32)}-${index}`}
                                className="relative rounded-md border bg-background p-2 pr-8"
                            >
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    className="absolute right-1 top-1 size-6"
                                    onClick={() => removeAttachment(index)}
                                >
                                    <XIcon className="size-4" />
                                </Button>
                                {attachment.type === "IMAGE" ? (
                                    <div className="space-y-1">
                                        <Image
                                            src={attachment.url}
                                            alt={attachment.name ?? "Attached reference image"}
                                            width={80}
                                            height={80}
                                            unoptimized
                                            className="h-20 w-20 rounded object-cover border"
                                        />
                                        <p className="max-w-24 truncate text-xs text-muted-foreground">
                                            {attachment.name ?? "Image"}
                                        </p>
                                    </div>
                                ) : attachment.type === "FIGMA" ? (
                                    <a
                                        href={attachment.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="flex items-center gap-1 text-xs text-primary hover:underline max-w-56 truncate"
                                    >
                                        <Link2Icon className="size-3" />
                                        {attachment.url}
                                    </a>
                                ) : (
                                    <div className="flex items-center gap-2 text-xs text-muted-foreground max-w-56">
                                        <FileTextIcon className="size-3.5 shrink-0" />
                                        <span className="truncate">
                                            {attachment.name ?? (attachment.type === "PDF" ? "PDF file" : "Text file")}
                                        </span>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}
                <div className="flex gap-x-2 items-end justify-between pt-2">
                    <div className="text-[10px] text-muted-foreground font-mono">
                        <kbd className="ml-auto pointer-events-none inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
                                <span>&#8984;</span>Enter
                            </kbd>
                            &nbsp;to submit
                        </div>
                        <Button
                            disabled={isButtonDisabled}
                            className={cn(
                                "size-8 rounded-full",
                                isButtonDisabled && "bg-muted-foreground border"
                            )}
                        >
                            {isPending ? (
                                <Loader2Icon className="size-4 animate-spin" />
                            ) : (
                                <ArrowUpIcon/>
                            )}
                        </Button>
                    </div>
                </form>
                <div className="flex-wrap justify-center gap-2 hidden md:flex max-w-3xl">
                    {PROJECT_TEMPLATES.map((template) => (
                        <Button
                            key={template.title}
                            variant="outline"
                            size="sm"
                            className="bg-white dark:bg-sidebar"
                            onClick={() => onSelect(template.prompt)}
                        >
                            {template.emoji} {template.title}
                        </Button>
                    ))}
                </div>
            </section>
        </Form>
    )
}
