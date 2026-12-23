import { forwardRef, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

/**
 * Overlay's own icons for the sidebar and page headers: rounder and a little heavier than Lucide, on the same 24px grid
 * and with the same names and props, so either can stand in for the other. Each is drawn from one shape that is a line at
 * rest and solid where you are: `ov-body` fills, `ov-detail` is cut out of it, `ov-dot` is always solid
 * (src/app/shell-icons.css). Everything else in the app uses Lucide.
 */
function icon(name: string, shapes: ReactNode): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, Parameters<LucideIcon>[0]>(function OverlayIcon(
    { size = 24, strokeWidth = 1.9, color = 'currentColor', absoluteStrokeWidth: _absolute, className, children, ...props }, ref,
  ) {
    return (
      <svg
        ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none"
        stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
        aria-hidden={props['aria-label'] ? undefined : true}
        className={className ? `ov-icon ${className}` : 'ov-icon'} {...props}
      >
        {shapes}
        {children}
      </svg>
    )
  })
  Icon.displayName = name
  return Icon as LucideIcon
}

export const Bot = icon('Bot', <><rect className="ov-body" x="3" y="8" width="18" height="12.2" rx="4.8"/><path d="M12 8V5.4"/><circle className="ov-dot" cx="12" cy="4" r="1.7"/><path className="ov-detail" strokeWidth={2.3} d="M8.7 12.9v2.4M15.3 12.9v2.4"/></>)
export const MessageSquare = icon('MessageSquare', <><path className="ov-body" d="M12 3.7c4.8 0 8.6 3.4 8.6 7.8s-3.8 7.8-8.6 7.8c-1.1 0-2.2-.18-3.2-.52l-3.5 1.5c-.7.3-1.4-.35-1.15-1.07l.92-2.7a7.4 7.4 0 0 1-1.67-5c0-4.4 3.8-7.8 8.6-7.8Z"/></>)
export const ListChecks = icon('ListChecks', <><rect className="ov-body" x="3.5" y="3.5" width="17" height="17" rx="5.6"/><path className="ov-detail" d="m8.3 12.3 2.6 2.6 4.9-5.4"/></>)
export const Ellipsis = icon('Ellipsis', <><circle className="ov-dot" cx="5.2" cy="12" r="1.7"/><circle className="ov-dot" cx="12" cy="12" r="1.7"/><circle className="ov-dot" cx="18.8" cy="12" r="1.7"/></>)
export const Building2 = icon('Building2', <><path className="ov-body" d="M5.5 20.5V6.6a3.1 3.1 0 0 1 3.1-3.1h6.8a3.1 3.1 0 0 1 3.1 3.1v13.9Z"/><path className="ov-detail" d="M9.7 8h.01M14.3 8h.01M9.7 12h.01M14.3 12h.01M12 20v-3.4"/></>)
export const User = icon('User', <><circle className="ov-body" cx="12" cy="7.8" r="4.1"/><path className="ov-body" d="M4.6 18.6c.8-3 3.7-4.6 7.4-4.6s6.6 1.6 7.4 4.6c.25 1-.5 1.9-1.5 1.9H6.1c-1 0-1.75-.9-1.5-1.9Z"/></>)
export const Bell = icon('Bell', <><path className="ov-body" d="M12 3.4a5.9 5.9 0 0 0-5.9 5.9v2.9c0 .55-.16 1.1-.46 1.56l-.95 1.46c-.55.85.06 1.98 1.07 1.98h12.48c1.01 0 1.62-1.13 1.07-1.98l-.95-1.46a2.9 2.9 0 0 1-.46-1.56V9.3A5.9 5.9 0 0 0 12 3.4Z"/><path d="M9.8 20.4a3.2 3.2 0 0 0 4.4 0"/></>)
export const Search = icon('Search', <><circle className="ov-body" cx="10.8" cy="10.8" r="6.9"/><path d="m16 16 4.3 4.3"/></>)
export const Plus = icon('Plus', <><path d="M12 4.8v14.4M4.8 12h14.4"/></>)
export const PanelLeft = icon('PanelLeft', <><rect className="ov-body" x="3" y="4.5" width="18" height="15" rx="4.6"/><path className="ov-detail" d="M9.4 4.8v14.4"/></>)
export const PanelRight = icon('PanelRight', <><rect className="ov-body" x="3" y="4.5" width="18" height="15" rx="4.6"/><path className="ov-detail" d="M14.6 4.8v14.4"/></>)
export const Archive = icon('Archive', <><path className="ov-body" d="M5 9.2v7.6a3.4 3.4 0 0 0 3.4 3.4h7.2a3.4 3.4 0 0 0 3.4-3.4V9.2Z"/><rect className="ov-body" x="3.3" y="4" width="17.4" height="5.2" rx="1.9"/><path className="ov-detail" d="M10 13.2h4"/></>)
export const Laptop = icon('Laptop', <><rect className="ov-body" x="4.5" y="4.5" width="15" height="11" rx="2.9"/><path d="M2.8 19.2h18.4"/></>)
export const CloudOff = icon('CloudOff', <><path className="ov-body" d="M9.4 5.9a5.9 5.9 0 0 1 8.5 4.5 4.2 4.2 0 0 1 2 7M16.4 18.8H7.3a4.5 4.5 0 0 1-.9-8.9"/><path d="m3.6 3.6 16.8 16.8"/></>)
export const FolderOpen = icon('FolderOpen', <><path className="ov-body" d="M3.3 8a3.4 3.4 0 0 1 3.4-3.4h2.1c.9 0 1.75.36 2.4 1l.7.7c.4.4.95.62 1.5.62h3.9A3.4 3.4 0 0 1 20.7 10.3V16a3.4 3.4 0 0 1-3.4 3.4H6.7A3.4 3.4 0 0 1 3.3 16Z"/></>)
export const Files = icon('Files', <><rect className="ov-body" x="7.8" y="3.4" width="12.8" height="13.6" rx="3.6"/><path d="M4 8.2v7.6a4.8 4.8 0 0 0 4.8 4.8h6.6"/></>)
export const FileText = icon('FileText', <><rect className="ov-body" x="4.7" y="3.3" width="14.6" height="17.4" rx="4.3"/><path className="ov-detail" d="M8.8 9h6.4M8.8 13h3.8"/></>)
export const Images = icon('Images', <><rect className="ov-body" x="3.4" y="4.2" width="17.2" height="15.6" rx="4.6"/><path className="ov-detail" d="m4.4 16.4 3.7-3.6a2 2 0 0 1 2.8 0l5.8 6M15.6 9.2h.01"/></>)
export const Workflow = icon('Workflow', <><path className="ov-body" d="M13.6 3.9 5.4 12.6c-.6.66-.14 1.72.75 1.72h4.5l-1 5.1c-.16.83.86 1.35 1.43.73l7.6-8.6c.6-.67.12-1.73-.77-1.73h-3.7l1.1-5.2c.18-.83-.85-1.35-1.71-.72Z"/></>)
export const List = icon('List', <><path d="M9 6.2h11.2M9 12h11.2M9 17.8h11.2"/><circle className="ov-dot" cx="4.7" cy="6.2" r="1.45"/><circle className="ov-dot" cx="4.7" cy="12" r="1.45"/><circle className="ov-dot" cx="4.7" cy="17.8" r="1.45"/></>)
export const SquareKanban = icon('SquareKanban', <><rect className="ov-body" x="3.4" y="4" width="7" height="16" rx="2.6"/><rect className="ov-body" x="13.6" y="4" width="7" height="10" rx="2.6"/></>)
export const ChartGantt = icon('ChartGantt', <><rect className="ov-body" x="3.4" y="4.2" width="10.4" height="5.4" rx="2.4"/><rect className="ov-body" x="9.6" y="14.4" width="11" height="5.4" rx="2.4"/></>)
export const Network = icon('Network', <><rect className="ov-body" x="8.2" y="3.2" width="7.6" height="6.4" rx="2.5"/><rect className="ov-body" x="2.8" y="14.8" width="6.6" height="6" rx="2.4"/><rect className="ov-body" x="14.6" y="14.8" width="6.6" height="6" rx="2.4"/><path d="M12 9.6v1.2M6.1 14.8v-1.4a2 2 0 0 1 2-2h7.8a2 2 0 0 1 2 2v1.4"/></>)
export const Hash = icon('Hash', <><path d="M4.4 9h15.8M3.8 15h15.8M10 4 7.8 20M16.2 4 14 20"/></>)
export const Ghost = icon('Ghost', <><path className="ov-body" d="M12 3.3a7.5 7.5 0 0 0-7.5 7.5v7.7c0 1.5 1.7 2.3 2.8 1.3l.5-.45a1.4 1.4 0 0 1 1.9.03l1 .95c.74.7 1.9.7 2.64 0l1-.95a1.4 1.4 0 0 1 1.9-.03l.46.45c1.1 1 2.8.2 2.8-1.3v-7.7A7.5 7.5 0 0 0 12 3.3Z"/><path className="ov-detail" strokeWidth={2.3} d="M9.4 10v2M14.6 10v2"/></>)
export const Puzzle = icon('Puzzle', <><rect className="ov-body" x="3.4" y="3.4" width="7.2" height="7.2" rx="2.5"/><rect className="ov-body" x="3.4" y="13.4" width="7.2" height="7.2" rx="2.5"/><rect className="ov-body" x="13.4" y="13.4" width="7.2" height="7.2" rx="2.5"/><path d="M17 3.9v6.2M13.9 7h6.2"/></>)
export const Mail = icon('Mail', <><rect className="ov-body" x="3" y="4.8" width="18" height="14.4" rx="4.4"/><path className="ov-detail" d="m7.4 9.8 3.4 2.5a2 2 0 0 0 2.4 0l3.4-2.5"/></>)
