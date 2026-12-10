import {
    CopyIcon,
    CopyCheckIcon,
    ChevronRight,
    FileIcon,
    FolderIcon,
    FileCode,
    FileText,
    FileType,
    Image as ImageIcon,
    Database,
    Lock,
    Package,
    Braces,
    Hash,
    Palette,
    Globe,
    DownloadIcon,
} from "lucide-react";
import JSZip from "jszip";
import { useState, useMemo, useCallback, Fragment, ReactNode } from "react";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { CodeView } from "@/components/code-view";
import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
} from "@/components/ui/resizable";
import { convertFilesToTreeItems, cn } from "@/lib/utils";
import { diffLines } from "@/lib/diff";
import { TreeView } from "./tree-view";

type FileCollection = { [path: string]: string };

export interface VersionSnapshot {
    id: string;
    label: string;
    files: FileCollection;
}

// React logo SVG component
const ReactIcon = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M12 10.11c1.03 0 1.87.84 1.87 1.89 0 1-.84 1.85-1.87 1.85S10.13 13 10.13 12c0-1.05.84-1.89 1.87-1.89M7.37 20c.63.38 2.01-.2 3.6-1.7-.52-.59-1.03-1.23-1.51-1.9a22.7 22.7 0 01-2.4-.36c-.51 2.14-.32 3.61.31 3.96m.71-5.74l-.29-.51c-.11.29-.22.58-.29.86.27.06.57.11.88.16l-.3-.51m6.54-.76l.81-1.5-.81-1.5c-.3-.53-.62-1-.91-1.47C13.17 9 12.6 9 12 9s-1.17 0-1.71.03c-.29.47-.61.94-.91 1.47L8.57 12l.81 1.5c.3.53.62 1 .91 1.47.54.03 1.11.03 1.71.03s1.17 0 1.71-.03c.29-.47.61-.94.91-1.47M12 6.78c-.19.22-.39.45-.59.72h1.18c-.2-.27-.4-.5-.59-.72m0 10.44c.19-.22.39-.45.59-.72h-1.18c.2.27.4.5.59.72M16.62 4c-.62-.38-2 .2-3.59 1.7.52.59 1.03 1.23 1.51 1.9.82.08 1.63.2 2.4.36.51-2.14.32-3.61-.32-3.96m-.7 5.74l.29.51c.11-.29.22-.58.29-.86-.27-.06-.57-.11-.88-.16l.3.51m1.45-7.05c1.47.84 1.63 3.05 1.01 5.63 2.54.75 4.37 1.99 4.37 3.68s-1.83 2.93-4.37 3.68c.62 2.58.46 4.79-1.01 5.63-1.46.84-3.45-.12-5.37-1.95-1.92 1.83-3.91 2.79-5.38 1.95-1.46-.84-1.62-3.05-1-5.63-2.54-.75-4.37-1.99-4.37-3.68s1.83-2.93 4.37-3.68c-.62-2.58-.46-4.79 1-5.63 1.47-.84 3.46.12 5.38 1.95 1.92-1.83 3.91-2.79 5.37-1.95M17.08 12c.34.75.64 1.5.89 2.26 2.1-.63 3.28-1.53 3.28-2.26s-1.18-1.63-3.28-2.26c-.25.76-.55 1.51-.89 2.26M6.92 12c-.34-.75-.64-1.5-.89-2.26-2.1.63-3.28 1.53-3.28 2.26s1.18 1.63 3.28 2.26c.25-.76.55-1.51.89-2.26m9 2.26l-.3.51c.31-.05.61-.1.88-.16-.07-.28-.18-.57-.29-.86l-.29.51m-2.89 4.04c1.59 1.5 2.97 2.08 3.59 1.7.64-.35.83-1.82.32-3.96-.77.16-1.58.28-2.4.36-.48.67-.99 1.31-1.51 1.9M8.08 9.74l.3-.51c-.31.05-.61.1-.88.16.07.28.18.57.29.86l.29-.51m2.89-4.04C9.38 4.2 8 3.62 7.37 4c-.63.35-.82 1.82-.31 3.96a22.7 22.7 0 012.4-.36c.48-.67.99-1.31 1.51-1.9z"/>
    </svg>
);

// TypeScript logo SVG component
const TypeScriptIcon = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M3 3h18v18H3V3zm10.71 14.86c.5.98 1.51 1.73 3.09 1.73 1.6 0 2.8-.83 2.8-2.36 0-1.41-.81-2.04-2.25-2.66l-.42-.18c-.73-.31-1.04-.52-1.04-1.02 0-.41.31-.73.81-.73.48 0 .8.21 1.09.73l1.31-.87c-.55-.96-1.33-1.33-2.4-1.33-1.51 0-2.48.96-2.48 2.23 0 1.38.81 2.03 2.03 2.55l.42.18c.78.34 1.24.55 1.24 1.13 0 .48-.45.83-1.15.83-.83 0-1.31-.43-1.67-1.03l-1.38.8zM10 17V12H8v-1.5h6V12h-2v5H10z"/>
    </svg>
);

// Get file icon based on extension
const getFileIcon = (filename: string, size: string = "w-4 h-4"): ReactNode => {
    const ext = filename.split('.').pop()?.toLowerCase();
    const name = filename.toLowerCase();

    // Special files
    if (name === 'package.json') return <Package className={`${size}`} />;
    if (name === 'package-lock.json') return <Lock className={`${size}`} />;
    if (name === 'tsconfig.json') return <TypeScriptIcon className={`${size}`} />;
    if (name === '.gitignore') return <FileText className={`${size}`} />;
    if (name === '.env' || name.startsWith('.env.')) return <Lock className={`${size}`} />;
    if (name === 'dockerfile') return <Database className={`${size}`} />;
    if (name === 'readme.md') return <FileText className={`${size}`} />;

    switch (ext) {
        case 'ts':
            return <TypeScriptIcon className={`${size}`} />;
        case 'tsx':
            return <ReactIcon className={`${size}`} />;
        case 'js':
            return <FileCode className={`${size}`} />;
        case 'jsx':
            return <ReactIcon className={`${size}`} />;
        case 'html':
            return <Globe className={`${size}`} />;
        case 'css':
            return <Palette className={`${size}`} />;
        case 'scss':
        case 'sass':
            return <Palette className={`${size}`} />;
        case 'json':
            return <Braces className={`${size}`} />;
        case 'md':
        case 'mdx':
            return <FileText className={`${size}`} />;
        case 'png':
        case 'jpg':
        case 'jpeg':
        case 'gif':
        case 'svg':
        case 'webp':
        case 'ico':
            return <ImageIcon className={`${size}`} />;
        case 'py':
            return <Hash className={`${size}`} />;
        case 'sql':
            return <Database className={`${size}`} />;
        case 'prisma':
            return <Database className={`${size}`} />;
        case 'woff':
        case 'woff2':
        case 'ttf':
        case 'otf':
            return <FileType className={`${size}`} />;
        default:
            return <FileIcon className={`${size} text-muted-foreground`} />;
    }
};

function getLanguageFromExtension(filename: string): string {
    const extension = filename.split(".").pop()?.toLowerCase();
    return extension || "text";
}

interface FileBreadcrumbProps {
    filePath: string;
    onNavigate?: (path: string) => void;
}

const FileBreadcrumb = ({ filePath, onNavigate }: FileBreadcrumbProps) => {
    const parts = filePath.split("/");

    return (
        <nav aria-label="File path" className="flex min-w-0 items-center gap-1 overflow-x-auto font-mono text-xs">
            {parts.map((part, index) => {
                const isLast = index === parts.length - 1;
                const currentPath = parts.slice(0, index + 1).join("/");

                return (
                    <Fragment key={currentPath}>
                        <button
                            type="button"
                            onClick={() => onNavigate?.(currentPath)}
                            aria-current={isLast ? "page" : undefined}
                            className={`
                                flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
                                ${isLast ? "text-foreground font-medium" : "text-muted-foreground"}
                            `}
                        >
                            {isLast ? (
                                <span aria-hidden>{getFileIcon(part, "w-3.5 h-3.5")}</span>
                            ) : (
                                <FolderIcon className="w-3.5 h-3.5" aria-hidden />
                            )}
                            <span className="truncate max-w-[150px]">{part}</span>
                        </button>
                        {!isLast && (
                            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden />
                        )}
                    </Fragment>
                );
            })}
        </nav>
    );
};

interface FileExplorerProps {
    files: FileCollection;
    activeVersionId?: string;
    versions?: VersionSnapshot[];
}

export const FileExplorer = ({ files, activeVersionId, versions = [] }: FileExplorerProps) => {
    const [selectedFile, setSelectedFile] = useState<string | null>(() => {
        const fileKeys = Object.keys(files);
        return fileKeys.length > 0 ? fileKeys[0] : null;
    });
    const [copied, setCopied] = useState(false);
    const [viewMode, setViewMode] = useState<"code" | "diff">("code");

    const comparableVersions = useMemo(
        () => versions.filter((v) => v.id !== activeVersionId),
        [versions, activeVersionId],
    );

    const defaultCompareId = useMemo(() => {
        if (!comparableVersions.length) return "";
        const activeIdx = versions.findIndex((v) => v.id === activeVersionId);
        if (activeIdx > 0) return versions[activeIdx - 1].id;
        return comparableVersions[comparableVersions.length - 1].id;
    }, [versions, activeVersionId, comparableVersions]);

    const [compareId, setCompareId] = useState<string>(defaultCompareId);
    const effectiveCompareId = comparableVersions.some((v) => v.id === compareId)
        ? compareId
        : defaultCompareId;

    const compareVersion = useMemo(
        () => comparableVersions.find((v) => v.id === effectiveCompareId) ?? null,
        [comparableVersions, effectiveCompareId],
    );

    const canDiff = comparableVersions.length > 0;
    const isDiffMode = canDiff && viewMode === "diff";

    const diffStatusByFile = useMemo(() => {
        const map = new Map<string, "added" | "modified" | "deleted">();
        if (!compareVersion) return map;
        const prev = compareVersion.files;
        const allPaths = new Set([...Object.keys(prev), ...Object.keys(files)]);
        for (const path of allPaths) {
            const inPrev = path in prev;
            const inCurr = path in files;
            if (!inPrev && inCurr) map.set(path, "added");
            else if (inPrev && !inCurr) map.set(path, "deleted");
            else if (prev[path] !== files[path]) map.set(path, "modified");
        }
        return map;
    }, [files, compareVersion]);

    const visibleFiles = useMemo(() => {
        if (!isDiffMode || !compareVersion) return files;
        const merged: FileCollection = { ...files };
        for (const [path, status] of diffStatusByFile.entries()) {
            if (status === "deleted" && !(path in merged)) {
                merged[path] = "";
            }
        }
        return merged;
    }, [files, isDiffMode, compareVersion, diffStatusByFile]);

    const treeData = useMemo(() => {
        return convertFilesToTreeItems(visibleFiles);
    }, [visibleFiles]);

    const activeFile = selectedFile && selectedFile in visibleFiles
        ? selectedFile
        : Object.keys(visibleFiles)[0] ?? null;

    const computedDiff = useMemo(() => {
        if (!isDiffMode || !activeFile || !compareVersion) return [];
        return diffLines(compareVersion.files[activeFile] ?? "", files[activeFile] ?? "");
    }, [isDiffMode, activeFile, compareVersion, files]);

    const diffCounts = useMemo(() => {
        let added = 0;
        let removed = 0;
        for (const line of computedDiff) {
            if (line.type === "add") added++;
            else if (line.type === "remove") removed++;
        }
        return { added, removed };
    }, [computedDiff]);

    const handleFileSelect = useCallback(
        (filePath: string) => {
            if (filePath in visibleFiles) {
                setSelectedFile(filePath);
            }
        },
        [visibleFiles]
    );

    const handleCopy = useCallback(async () => {
        if (activeFile && files[activeFile] !== undefined) {
            await navigator.clipboard.writeText(files[activeFile]);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    }, [activeFile, files]);

    const handleDownloadAll = useCallback(async () => {
        const zip = new JSZip();

        // Add all files to the zip
        Object.entries(files).forEach(([path, content]) => {
            zip.file(path, content);
        });

        // Generate the zip file
        const blob = await zip.generateAsync({ type: "blob" });

        // Create download link and trigger download
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "project-files.zip";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }, [files]);

    return (
        <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={30} minSize={20} className="bg-card">
                <div className="flex h-full flex-col">
                    {isDiffMode && diffStatusByFile.size > 0 && (
                        <div className="border-b border-border px-3 py-2">
                            <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                                Changed files ({diffStatusByFile.size})
                            </p>
                            <div className="flex max-h-36 flex-col gap-0.5 overflow-auto">
                                {[...diffStatusByFile.entries()].map(([path, status]) => (
                                    <button
                                        key={path}
                                        type="button"
                                        onClick={() => setSelectedFile(path)}
                                        className={cn(
                                            "flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-mono text-xs transition-colors hover:bg-muted",
                                            activeFile === path && "bg-muted font-medium text-foreground",
                                        )}
                                    >
                                        <span className="truncate">{path}</span>
                                        <span
                                            className={cn(
                                                "shrink-0 font-bold",
                                                status === "added" && "text-success-strong",
                                                status === "deleted" && "text-destructive",
                                                status === "modified" && "text-foreground",
                                            )}
                                        >
                                            {status === "added" ? "+" : status === "deleted" ? "-" : "~"}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    <div className="min-h-0 flex-1 overflow-auto">
                        <TreeView
                            data={treeData}
                            value={activeFile}
                            onSelect={handleFileSelect}
                        />
                    </div>
                </div>
            </ResizablePanel>
            <ResizableHandle className="bg-border focus-visible:ring-2 focus-visible:ring-ring" />
            <ResizablePanel defaultSize={70} minSize={40}>
                {activeFile ? (
                    <div className="h-full w-full flex flex-col">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
                            <FileBreadcrumb
                                filePath={activeFile}
                                onNavigate={handleFileSelect}
                            />
                            <div className="flex shrink-0 items-center gap-1.5">
                                {canDiff && (
                                    <>
                                        {isDiffMode && (
                                            <select
                                                aria-label="Compare with version"
                                                value={effectiveCompareId}
                                                onChange={(e) => setCompareId(e.target.value)}
                                                className="h-8 max-w-[140px] rounded-full border border-border bg-muted px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                            >
                                                {comparableVersions.map((v) => (
                                                    <option key={v.id} value={v.id}>
                                                        vs {v.label}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                        <div
                                            role="group"
                                            aria-label="Code view mode"
                                            className="inline-flex h-8 items-center rounded-full bg-muted p-0.5"
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setViewMode("code")}
                                                aria-pressed={!isDiffMode}
                                                className={cn(
                                                    "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
                                                    !isDiffMode
                                                        ? "bg-card text-foreground shadow-[0_1px_3px_rgba(11,27,51,.14)]"
                                                        : "text-muted-foreground hover:text-foreground",
                                                )}
                                            >
                                                Code
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setViewMode("diff")}
                                                aria-pressed={isDiffMode}
                                                className={cn(
                                                    "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
                                                    isDiffMode
                                                        ? "bg-card text-foreground shadow-[0_1px_3px_rgba(11,27,51,.14)]"
                                                        : "text-muted-foreground hover:text-foreground",
                                                )}
                                            >
                                                Diff
                                            </button>
                                        </div>
                                    </>
                                )}
                                <Hint text="Download all files" side="bottom">
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-8 shrink-0 rounded-xl hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                                        onClick={handleDownloadAll}
                                        aria-label="Download all files"
                                    >
                                        <DownloadIcon className="w-4 h-4" aria-hidden />
                                    </Button>
                                </Hint>
                                <Hint text={copied ? "Copied" : "Copy this file"} side="bottom">
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-8 shrink-0 rounded-xl hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                                        onClick={handleCopy}
                                        disabled={files[activeFile] === undefined}
                                        aria-label={copied ? "Copied" : "Copy this file"}
                                    >
                                        {copied ? (
                                            <CopyCheckIcon className="w-4 h-4 text-success-strong" aria-hidden />
                                        ) : (
                                            <CopyIcon className="w-4 h-4" aria-hidden />
                                        )}
                                    </Button>
                                </Hint>
                            </div>
                        </div>
                        <div
                            tabIndex={0}
                            role="region"
                            aria-label={`${isDiffMode ? "Diff" : "Code"} of ${activeFile}`}
                            className="min-h-0 flex-1 overflow-auto bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                            {isDiffMode ? (
                                <div className="min-w-full font-mono text-[13px] leading-6">
                                    <div className="flex items-center justify-between border-b border-border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
                                        <span>
                                            Comparing with {compareVersion?.label}
                                        </span>
                                        <span className="flex items-center gap-2 font-mono">
                                            <span className="text-success-strong">+{diffCounts.added}</span>
                                            <span className="text-destructive">-{diffCounts.removed}</span>
                                        </span>
                                    </div>
                                    {diffCounts.added === 0 && diffCounts.removed === 0 ? (
                                        <div className="p-6 text-center font-sans text-sm text-muted-foreground">
                                            No changes in this file compared to {compareVersion?.label}.
                                        </div>
                                    ) : (
                                        <table className="w-full border-collapse">
                                            <tbody>
                                                {computedDiff.map((line, idx) => (
                                                    <tr
                                                        key={idx}
                                                        className={cn(
                                                            line.type === "add" && "bg-success-soft",
                                                            line.type === "remove" && "bg-destructive-soft",
                                                        )}
                                                    >
                                                        <td className="w-10 select-none border-r border-border/50 px-2 text-right text-[11px] text-muted-foreground">
                                                            {line.oldLine ?? ""}
                                                        </td>
                                                        <td className="w-10 select-none border-r border-border/50 px-2 text-right text-[11px] text-muted-foreground">
                                                            {line.newLine ?? ""}
                                                        </td>
                                                        <td
                                                            className={cn(
                                                                "w-5 select-none px-1.5 text-center font-bold",
                                                                line.type === "add" && "text-success-strong",
                                                                line.type === "remove" && "text-destructive",
                                                                line.type === "context" && "text-muted-foreground",
                                                            )}
                                                        >
                                                            {line.type === "add" ? "+" : line.type === "remove" ? "-" : " "}
                                                        </td>
                                                        <td className="whitespace-pre px-2 text-foreground">
                                                            {line.text}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}
                                </div>
                            ) : (
                                <CodeView
                                    code={files[activeFile] ?? ""}
                                    lang={getLanguageFromExtension(activeFile)}
                                />
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
                        Pick a file on the left to see what is inside
                    </div>
                )}
            </ResizablePanel>
        </ResizablePanelGroup>
    );
};
