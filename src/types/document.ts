export type TextAlign = "left" | "center" | "right" | "justify";

export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  highlight?: string;
  fontSize?: number;
  link?: string;
}

export type DocBlock =
  | {
      id: string;
      type: "paragraph";
      align?: TextAlign;
      runs: TextRun[];
    }
  | {
      id: string;
      type: "heading";
      level: 1 | 2 | 3 | 4;
      align?: TextAlign;
      runs: TextRun[];
    }
  | {
      id: string;
      type: "list";
      ordered: boolean;
      items: TextRun[][];
    }
  | {
      id: string;
      type: "quote";
      runs: TextRun[];
    }
  | {
      id: string;
      type: "code";
      language?: string;
      text: string;
    }
  | {
      id: string;
      type: "divider";
    }
  | {
      id: string;
      type: "table";
      rows: TextRun[][][];
    }
  | {
      id: string;
      type: "image";
      dataUrl: string;
      alt?: string;
      width?: number;
    };

export interface LiteDoc {
  title: string;
  blocks: DocBlock[];
}
