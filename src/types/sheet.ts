export type CellAlign = "left" | "center" | "right";
export type NumberFormat = "general" | "number" | "currency" | "percent";

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  bg?: string;
  align?: CellAlign;
  format?: NumberFormat;
  decimals?: number;
}

export interface CellData {
  /** Raw user input. Formulas start with '=' */
  raw: string;
  style?: CellStyle;
}

export interface MergeRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface SheetTab {
  id: string;
  name: string;
  /** Sparse cell map keyed by "row,col" (0-indexed) */
  cells: Record<string, CellData>;
  colWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  frozenRows?: number;
  frozenCols?: number;
  merges?: MergeRange[];
}

export interface LiteWorkbook {
  title: string;
  activeSheetIndex: number;
  sheets: SheetTab[];
}

export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface SheetSelectionInfo {
  activeRow: number;
  activeCol: number;
  range: CellRange;
  address: string;
  rawValue: string;
  displayValue: string;
  style: CellStyle;
  stats: {
    count: number;
    numericCount: number;
    sum: number;
    avg: number;
    min: number;
    max: number;
  };
}
