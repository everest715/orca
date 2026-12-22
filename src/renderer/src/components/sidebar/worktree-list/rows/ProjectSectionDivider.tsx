import React from 'react'
import { cn } from '@/lib/class-names'

/** Hairline between sibling project blocks; nested projects draw shorter than top-level groups. */
export function ProjectSectionDivider({
  depth
}: {
  depth: number | null | undefined
}): React.JSX.Element | null {
  if (depth == null) {
    return null
  }
  return (
    <div
      aria-hidden="true"
      data-project-section-divider=""
      data-project-section-divider-depth={depth}
      className={cn(
        'pointer-events-none absolute top-0 h-px bg-worktree-sidebar-divider',
        depth === 0 ? 'inset-x-2' : 'left-1/4 right-1/4'
      )}
    />
  )
}
