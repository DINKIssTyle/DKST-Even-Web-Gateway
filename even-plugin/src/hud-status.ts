import { getTextWidth, TEXT_WIDTH, truncateToWidth } from './display-lines.ts';

export const HEADER_HEIGHT = 27;

export interface HeaderLayout {
  left: { x: number; width: number; content: string };
  right: { x: number; width: number; content: string };
  inputSinkX: number;
}

export function buildHeaderLayout(leftText: string, time: string, battery: string): HeaderLayout {
  const rightContent = `${time} | ${battery}`;
  const rightWidth = Math.min(200, Math.ceil(getTextWidth(rightContent)) + 8);
  const rightX = Math.max(0, TEXT_WIDTH - rightWidth);
  const inputSinkX = Math.max(124, rightX - 28);
  const leftWidth = Math.max(120, inputSinkX - 8);
  return {
    left: { x: 0, width: leftWidth, content: truncateToWidth(leftText, leftWidth) },
    right: { x: rightX, width: rightWidth, content: rightContent },
    inputSinkX,
  };
}
