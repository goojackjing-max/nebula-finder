/* 拖拽共享状态
 * HTML5 拖放的 dataTransfer.getData() 在 dragover 阶段出于安全原因读不到，
 * 因此用一个模块级变量保存当前被拖动的文件路径，供各放置目标共享判断与高亮。
 */
let draggingPaths: string[] = []

export function setDraggingPaths(paths: string[]): void {
  draggingPaths = paths
}

export function getDraggingPaths(): string[] {
  return draggingPaths
}

export function clearDraggingPaths(): void {
  draggingPaths = []
}

export function hasDragging(): boolean {
  return draggingPaths.length > 0
}
