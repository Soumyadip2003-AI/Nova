import { getNovaRustBridge } from "@/lib/rust-core/bridge";

export type DiffLine = {
    type: "context" | "add" | "remove";
    text: string;
    oldLine?: number;
    newLine?: number;
};

/**
 * Compact LCS-based line diff for inspecting changes between two saved
 * Nova Fragment versions without adding an external dependency.
 */
export function diffLines(before: string, after: string): DiffLine[] {
    const rust = getNovaRustBridge();
    if (rust) return rust.diffLines(before, after);
    if (before === after) {
        if (!after) return [];
        return after.split("\n").map((text, idx) => ({
            type: "context" as const,
            text,
            oldLine: idx + 1,
            newLine: idx + 1,
        }));
    }

    const a = before ? before.split("\n") : [];
    const b = after ? after.split("\n") : [];

    // Guard against quadratic blowup on huge generated files (e.g. lockfiles).
    if (a.length * b.length > 400_000) {
        return [
            ...a.map((text, i) => ({ type: "remove" as const, text, oldLine: i + 1 })),
            ...b.map((text, i) => ({ type: "add" as const, text, newLine: i + 1 })),
        ];
    }

    const n = a.length;
    const m = b.length;
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i][j] = a[i] === b[j]
                ? dp[i + 1][j + 1] + 1
                : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }

    const out: DiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (a[i] === b[j]) {
            out.push({ type: "context", text: a[i], oldLine: i + 1, newLine: j + 1 });
            i++;
            j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            out.push({ type: "remove", text: a[i], oldLine: i + 1 });
            i++;
        } else {
            out.push({ type: "add", text: b[j], newLine: j + 1 });
            j++;
        }
    }
    while (i < n) {
        out.push({ type: "remove", text: a[i], oldLine: i + 1 });
        i++;
    }
    while (j < m) {
        out.push({ type: "add", text: b[j], newLine: j + 1 });
        j++;
    }
    return out;
}
