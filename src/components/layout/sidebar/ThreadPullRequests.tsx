'use client'

import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import type { WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@overlay/ui/primitives'

const STATES = {
  draft: { icon: GitPullRequestDraft, label: 'Draft', color: 'text-(--muted)' },
  open: { icon: GitPullRequest, label: 'Open', color: 'text-green-700 dark:text-green-400' },
  merged: { icon: GitMerge, label: 'Merged', color: 'text-purple-600 dark:text-purple-400' },
  closed: { icon: GitPullRequestClosed, label: 'Closed', color: 'text-orange-700 dark:text-orange-400' },
}

export function ThreadPullRequests({ pullRequests }: { pullRequests?: readonly WorkspaceThreadPullRequest[] }) {
  if (!pullRequests?.length) return null
  const groups = Object.entries(STATES).flatMap(([state, meta]) => {
    const count = pullRequests.filter(pr => pr.state === state).length
    return count ? [{ ...meta, state, count }] : []
  })
  const label = `Pull requests: ${groups.map(group => `${group.count} ${group.label.toLowerCase()}`).join(', ')}`
  return <Popover>
    <DelayedTooltip label={label} side="right" className="shrink-0">
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto shrink-0 gap-1 rounded-md p-0 hover:bg-transparent" aria-label={label}>
          {groups.map(({ state, icon: Icon, color, count }) => <span key={state} className={`inline-flex items-center gap-0.5 ${color}`}>
            <Icon size={14} aria-hidden />{count > 1 ? <span className="text-[10px]">{count}</span> : null}
          </span>)}
        </Button>
      </PopoverTrigger>
    </DelayedTooltip>
    <PopoverContent side="right" align="start" className="w-80 max-w-[calc(100vw-2rem)] rounded-2xl p-1.5" aria-label="Thread pull requests">
      <h3 className="px-3 py-2 text-sm font-medium">Pull requests <span className="ml-1 text-xs text-(--muted)">{pullRequests.length}</span></h3>
      <div className="max-h-80 overflow-y-auto">
        {pullRequests.map(pr => {
          const { icon: Icon, color, label: state } = STATES[pr.state]
          return <Button key={`${pr.owner}/${pr.repo}#${pr.number}`} asChild variant="ghost" className="h-auto w-full items-start justify-start gap-2.5 rounded-xl p-3 text-left font-normal">
            <a href={`https://github.com/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/pull/${pr.number}`} target="_blank" rel="noopener noreferrer">
              <Icon size={16} className={`mt-0.5 shrink-0 ${color}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 whitespace-normal break-words text-sm font-medium leading-5">{pr.title || `Pull request #${pr.number}`}</span>
                <span className="mt-1 flex items-center gap-2 text-xs text-(--muted)">
                  <span className="truncate">{pr.owner}/{pr.repo} #{pr.number}</span>
                  <span title={`Last observed ${new Date(pr.observedAt).toLocaleString()}`} className={`ml-auto shrink-0 ${color}`}>{state}</span>
                </span>
              </span>
            </a>
          </Button>
        })}
      </div>
    </PopoverContent>
  </Popover>
}
