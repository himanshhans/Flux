import { protectedProcedure, createTRPCRouter } from "@/trpc/init";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { TRPCError } from "@trpc/server";
import {
    agentModeSchema,
    codingProviderSchema,
    messageAttachmentsSchema,
    messageValueSchema,
} from "../shared";

export const messagesRouter = createTRPCRouter({
    getMany: protectedProcedure
      .input(
        z.object({
            projectId: z.string().min(1, { message: "Project ID is required" }),
        }),
      )
      .query(async ({ input, ctx })=> {
        const messages = await prisma.message.findMany({
            where: {
                projectId: input.projectId,
                project: {
                    userId: ctx.auth.userId,
                },
            },
            include: {
                fragment: true,
                attachments: true,
            },
            orderBy: {
                updatedAt: "asc",
            },
            // include: {
            //     fragment: true,
            // },
        });

        return messages;
      }),
    create: protectedProcedure
      .input(
        z.object({
            value: messageValueSchema,
            projectId: z.string().min(1, { message: "Project ID is required" }),
            attachments: messageAttachmentsSchema.default([]),
            mode: agentModeSchema.optional(),
            codingProvider: codingProviderSchema.optional(),
        }).refine(
            (value) => value.value.length > 0 || value.attachments.length > 0,
            { message: "Message or attachment is required", path: ["value"] },
        ),
      )
      .mutation(async ({ input, ctx }) => {
        const existingProject = await prisma.project.findUnique({
            where: {
                id: input.projectId,
                userId: ctx.auth.userId,
            },
        });

        if (!existingProject) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Project not found"});
        }

        const createdMessage = await prisma.message.create
        ({
            data: {
                projectId: existingProject.id,
                content: input.value,
                role: "USER",
                type: "RESULT",
                attachments: {
                    create: input.attachments.map((attachment) => ({
                        type: attachment.type,
                        url: attachment.url,
                        name: attachment.name,
                        mimeType: attachment.mimeType,
                        size: attachment.size,
                    })),
                },
            },
            include: {
                attachments: true,
            },
        });
        await inngest.send({
            name: "code-agent/run",
            data: {
                value: input.value,
                projectId: input.projectId,
                attachments: input.attachments,
                mode: input.mode,
                codingProvider: input.codingProvider,
            },
        });

        return createdMessage;
      }),
});
