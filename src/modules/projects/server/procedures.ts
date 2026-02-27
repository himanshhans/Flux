import { protectedProcedure, createTRPCRouter } from "@/trpc/init";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { generateSlug } from "random-word-slugs";
import { TRPCError } from "@trpc/server";
import {
    agentModeSchema,
    codingProviderSchema,
    messageAttachmentsSchema,
    messageValueSchema,
} from "@/modules/messages/shared";

export const projectsRouter = createTRPCRouter({
    getOne: protectedProcedure
        .input(z.object({
            id: z.string().min(1, { message: "Id is required" }),
        }))
        .query(async ({ input, ctx }) =>{
            const existingProject = await prisma.project.findUnique({
                where: {
                    id: input.id,
                    userId: ctx.auth.userId,
                },
            });
            if (!existingProject) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" })
            }

            return existingProject;
        }), 
    
    getMany: protectedProcedure
      .query(async ({ ctx }) => {
        const projects = await prisma.project.findMany({
            where: {
                userId: ctx.auth.userId,
            },
            orderBy: {
                updatedAt: "desc",
            },
        });
        return projects;
      }),
    create: protectedProcedure
      .input(
        z.object({
            value: messageValueSchema,
            attachments: messageAttachmentsSchema.default([]),
            mode: agentModeSchema.optional(),
            codingProvider: codingProviderSchema.optional(),
        }).refine(
            (value) => value.value.length > 0 || value.attachments.length > 0,
            { message: "Message or attachment is required", path: ["value"] },
        ),
      )
      .mutation(async ({ input, ctx }) => {
        const createdProject = await prisma.project.create({
            data: {
                userId: ctx.auth.userId,
                name: generateSlug(2, {
                    format: "kebab",
                }),
                messages: {
                    create: {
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
                    }
                }
            
            }
        });

        await inngest.send({
            name: "code-agent/run",
            data: {
                value: input.value,
                projectId: createdProject.id,
                attachments: input.attachments,
                mode: input.mode,
                codingProvider: input.codingProvider,
            },
        });

            return createdProject;
      }),
});
