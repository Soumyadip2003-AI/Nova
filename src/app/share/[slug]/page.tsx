import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { isEnvFilePath } from "@/lib/env-filter";
import { isPreviewAlive } from "@/lib/preview";
import { ShareView } from "./share-view";

export const dynamic = "force-dynamic";

interface SharePageProps {
    params: Promise<{ slug: string }>;
}

function normalizeFiles(rawFiles: unknown): Record<string, string> {
    if (!rawFiles || typeof rawFiles !== "object" || Array.isArray(rawFiles)) {
        return {};
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawFiles as Record<string, unknown>)) {
        if (typeof value === "string" && !isEnvFilePath(key)) {
            result[key] = value;
        }
    }
    return result;
}

export async function generateMetadata({ params }: SharePageProps): Promise<Metadata> {
    const { slug } = await params;
    const project = await prisma.project.findFirst({
        where: { shareSlug: slug, isPublic: true },
        select: { name: true },
    });

    if (!project) {
        return {
            title: "Project not found",
        };
    }

    return {
        title: project.name,
        description: `Read-only preview and code for ${project.name}, built with Nova.`,
    };
}

export default async function SharePage({ params }: SharePageProps) {
    const { slug } = await params;

    const project = await prisma.project.findFirst({
        where: { shareSlug: slug, isPublic: true },
        include: {
            messages: {
                where: { fragment: { isNot: null } },
                orderBy: { createdAt: "desc" },
                take: 1,
                include: { fragment: true },
            },
        },
    });

    if (!project) {
        notFound();
    }

    const latestFragment = project.messages[0]?.fragment ?? null;
    const previewAlive = latestFragment?.sandboxUrl
        ? await isPreviewAlive(latestFragment.sandboxUrl)
        : false;

    // Pass only public, read-only fields — never chat messages or owner identifiers.
    return (
        <ShareView
            projectName={project.name}
            previewAlive={previewAlive}
            fragment={
                latestFragment
                    ? {
                          id: latestFragment.id,
                          title: latestFragment.title,
                          sandboxUrl: latestFragment.sandboxUrl,
                          files: normalizeFiles(latestFragment.files),
                      }
                    : null
            }
        />
    );
}
