import type { ReactNode } from 'react';
export interface DiffHunk {
    path: string;
    oldText: string | null;
    newText: string;
}
export interface DiffBlockProps {
    diffs: DiffHunk[];
    labels: DiffBlockLabels;
    maxLines?: number | undefined;
    className?: string | undefined;
}
export interface DiffBlockLabels {
    copy: string;
    copied: string;
    collapseAria: string;
    expandAria: (hidden: number) => string;
    collapse: string;
    expand: (hidden: number) => string;
    files: (count: number) => string;
}
export interface ReadBlockLine {
    number: number;
    text: string;
}
export interface ReadBlockProps {
    label?: string | undefined;
    lines: readonly ReadBlockLine[];
    labels: ReadBlockLabels;
    totalLines: number;
    lang?: string | undefined;
    maxLines?: number | undefined;
    className?: string | undefined;
}
export interface ReadBlockLabels {
    window: (shown: number, total: number) => string;
    copy: string;
    copied: string;
    collapseAria: string;
    expandAria: (hidden: number) => string;
    collapse: string;
    expand: (hidden: number) => string;
}
export interface SearchBlockLineMatch {
    lineNumber: number;
    line: string;
}
export interface SearchFileGroup {
    path: string;
    matches: SearchBlockLineMatch[];
}
interface SearchBlockCommon {
    labels: SearchBlockLabels;
    truncated: boolean;
    total: number;
    maxLines?: number | undefined;
    className?: string | undefined;
}
export interface SearchBlockLabels {
    pathsSummary: (shown: number, total: number, truncated: boolean) => string;
    matchesSummary: (shown: number, total: number, files: number, truncated: boolean) => string;
    copy: string;
    copied: string;
    noResults: string;
    collapseAria: string;
    expandAria: (hidden: number) => string;
    collapse: string;
    expand: (hidden: number) => string;
}
export interface SearchMatchesBlockProps extends SearchBlockCommon {
    kind: 'matches';
    files: SearchFileGroup[];
}
export interface SearchPathsBlockProps extends SearchBlockCommon {
    kind: 'paths';
    paths: string[];
}
export type SearchBlockProps = SearchMatchesBlockProps | SearchPathsBlockProps;
export interface TerminalBlockLabels {
    signal: (signal: string) => string;
    exitCode: (exitCode: number) => string;
    running: string;
    failed: string;
    done: string;
    copy: string;
    copied: string;
    noOutput: string;
    collapseAria: string;
    collapse: string;
    expandAria: (hidden: number) => string;
    expand: (hidden: number) => string;
}
export interface TerminalBlockProps {
    command: string;
    cwd?: string | undefined;
    home?: string | undefined;
    output?: string | undefined;
    exitCode?: number | undefined;
    signal?: string | undefined;
    running?: boolean | undefined;
    maxLines?: number | undefined;
    className?: string | undefined;
    labels: TerminalBlockLabels;
}
export interface WebSourceView {
    url: string;
    title?: string | undefined;
    snippet?: string | undefined;
    publishedAt?: string | undefined;
}
export interface WebSearchBlockProps {
    kind: 'search';
    labels: WebBlockLabels;
    answer?: string | undefined;
    sources: WebSourceView[];
    truncated: boolean;
    className?: string | undefined;
}
export interface WebFetchBlockProps {
    kind: 'fetch';
    labels: WebBlockLabels;
    url: string;
    statusCode: number;
    truncated: boolean;
    className?: string | undefined;
}
export type WebBlockProps = WebSearchBlockProps | WebFetchBlockProps;
export interface WebBlockLabels {
    noResults: string;
    sourcesTruncated: string;
    http: string;
    contentTruncated: string;
    markdown: MarkdownLabels;
}
export interface JsonTreeLabels {
    copyValue: string;
    copyJson: string;
    copyPath: string;
    copyPrettyJson: string;
    copyCompactJson: string;
    copied: string;
    copyFailed: string;
    collapseNode: string;
    expandNode: string;
    copyButtonTitle: (action: string) => string;
}
export interface JsonTreeProps {
    data: object | unknown[];
    label: string;
    className?: string | undefined;
    copyable?: boolean;
    expandTopLevel?: boolean;
    labels: JsonTreeLabels;
}
export interface DisclosureRowProps {
    icon: ReactNode;
    title: string;
    open: boolean;
    expandable: boolean;
    onToggle: () => void;
    expandOnRowClick?: boolean | undefined;
    previewChevron?: boolean | undefined;
    keepContentWhenOpen?: boolean | undefined;
    collapsedContent?: ReactNode;
    children?: ReactNode;
    className?: string | undefined;
    rowClassName?: string | undefined;
    leadingClassName?: string | undefined;
    chevronClassName?: string | undefined;
    titleClassName?: string | undefined;
}
export interface MarkdownCodeLabels {
    copyLabel: string;
    copiedLabel: string;
}
export interface MarkdownLabels {
    code: MarkdownCodeLabels;
    footnotes: string;
}
export interface MarkdownPathImages {
    resolve(value: string): string | undefined;
}
export interface MarkdownFileMentions {
    resolve(value: string): {
        open: () => void;
        label: string;
        title: string;
    } | undefined;
}
