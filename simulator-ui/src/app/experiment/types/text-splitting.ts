export type SplitStrategy =
  | "recursive-character"
  | "character"
  | "parent-child";

export interface SplitStrategyItem {
  key: SplitStrategy;
  value: string;
  disabled: boolean;
}

export const SplitStrategyList: SplitStrategyItem[] = [
  {
    key: "character",
    value: "Fixed character",
    disabled: false,
  },
  {
    key: "recursive-character",
    value: "Recursive character",
    disabled: false,
  },
  {
    key: "parent-child",
    value: "Parent-child",
    disabled: false,
  },
];

export interface TextBlock {
  text: string;
}

export interface EnhancedTextBlock extends TextBlock {
  startIndex: number;
  endIndex: number;
  overlapText?: string;
  parentId?: number;
  isParent?: boolean;
  parentText?: string;
}

export interface Separator {
  id: string;
  charInput: string;
  char: string;
  display: string;
}

export const DEFAULT_SEPARATORS: Separator[] = [
  {
    id: "double-break",
    charInput: String.raw`\n\n`,
    char: "\n\n",
    display: "¶¶",
  },
  {
    id: "single-break",
    charInput: String.raw`\n`,
    char: "\n",
    display: "¶",
  },
  {
    id: "space",
    charInput: " ",
    char: " ",
    display: "␣",
  },
];

/** Empty separator: LangChain then cuts every N characters, even mid-word. */
export const EVERY_CHARACTER_SEPARATOR: Separator = {
  id: "every-character",
  charInput: "",
  char: "",
  display: "Every char",
};

/** Single-choice options for the Fixed Character strategy. */
export const FIXED_SEPARATOR_PRESETS: Separator[] = [
  EVERY_CHARACTER_SEPARATOR,
  ...DEFAULT_SEPARATORS,
];

export const DEFAULT_FIXED_SEPARATOR: Separator = EVERY_CHARACTER_SEPARATOR;
export const DEFAULT_RECURSIVE_SEPARATORS: Separator[] = DEFAULT_SEPARATORS;
