/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import {
  measureElement as defaultMeasureElement,
  observeElementRect as defaultObserveElementRect,
  type Rect,
  type VirtualItem,
  type Virtualizer,
} from '@tanstack/react-virtual'

export function createObserveNonZeroElementRect<TScrollElement extends Element>(
  fallback: Rect
) {
  return (
    instance: Virtualizer<TScrollElement, Element>,
    callback: (rect: Rect) => void
  ): void | (() => void) =>
    defaultObserveElementRect(instance, (rect) => {
      if (rect.width === 0 && rect.height === 0) {
        callback(fallback)
        return
      }
      callback(rect)
    })
}

export function measureElementWithFallback<
  TScrollElement extends Element,
  TItemElement extends Element,
>(
  element: TItemElement,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<TScrollElement, TItemElement>
): number {
  const measured = defaultMeasureElement(element, entry, instance)
  if (measured > 0) {
    return measured
  }
  return instance.options.estimateSize(instance.indexFromElement(element))
}

export function getVirtualTrackPadding(
  virtualItems: VirtualItem[],
  totalSize: number
): { start: number; end: number } {
  const first = virtualItems[0]
  const last = virtualItems.at(-1)
  if (!first || !last) {
    return { start: 0, end: 0 }
  }
  return {
    start: first.start,
    end: Math.max(0, totalSize - last.end),
  }
}
