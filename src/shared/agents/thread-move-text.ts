/** The lines saying where a thread moved (internal/develop/private-threads.md, "Moving a thread"). */

/** "Moved to MacBook Pro · Payroll folder copied down · Synced". */
export function movedToComputerText(args: { computerName: string | null; folderName?: string | null; synced?: boolean | null }) {
  return [
    `Moved to ${args.computerName ?? 'your computer'}`,
    args.folderName ? `${args.folderName} folder copied down` : null,
    args.synced === true ? 'Synced' : args.synced === false ? 'Not synced' : null,
  ].filter(Boolean).join(' · ')
}

/** "Moved to the cloud · Payroll synced to Files". */
export function movedToCloudText(folderName?: string | null) {
  return ['Moved to the cloud', folderName ? `${folderName} synced to Files` : null].filter(Boolean).join(' · ')
}
