import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";

export type ProjectAccessRole = "OWNER" | "EDITOR" | "VIEWER";

const ROLE_RANK: Record<ProjectAccessRole, number> = {
    VIEWER: 1,
    EDITOR: 2,
    OWNER: 3,
};

export async function getProjectAccess(projectId: string, userId: string) {
    const row = await prisma.project.findUnique({
        where: { id: projectId },
        include: {
            members: {
                where: { userId },
                select: { role: true },
            },
        },
    });
    if (!row) return null;

    const { members, ...project } = row;
    let role: ProjectAccessRole | null = null;
    if (project.userId === userId) {
        role = "OWNER";
    } else if (members[0]) {
        role = members[0].role;
    }

    if (!role) return null;
    return { project, role };
}

export async function requireProjectAccess(
    projectId: string,
    userId: string,
    min: ProjectAccessRole = "VIEWER",
) {
    const access = await getProjectAccess(projectId, userId);
    if (!access || ROLE_RANK[access.role] < ROLE_RANK[min]) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
    }
    return access;
}

export async function requireFragmentAccess(
    fragmentId: string,
    userId: string,
    min: ProjectAccessRole = "VIEWER",
) {
    const fragment = await prisma.fragment.findUnique({
        where: { id: fragmentId },
        include: {
            message: {
                select: { projectId: true },
            },
        },
    });
    if (!fragment) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });
    }

    const { role } = await requireProjectAccess(fragment.message.projectId, userId, min);
    return { fragment, projectId: fragment.message.projectId, role };
}
