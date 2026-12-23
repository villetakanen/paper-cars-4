export interface ToolbarIconLayer {
  readonly path: string;
  readonly fill?: string;
  readonly stroke?: string;
}

/** SVG paths in a 24 × 24 view box. */
export type ToolbarIcon = string | readonly ToolbarIconLayer[];

export interface ToolbarTool {
  readonly id: string;
  readonly label: string;
  readonly icon: ToolbarIcon;
}

export interface ToolbarCategory {
  readonly id: string;
  readonly label: string;
  readonly tools: readonly [ToolbarTool, ...ToolbarTool[]];
}
