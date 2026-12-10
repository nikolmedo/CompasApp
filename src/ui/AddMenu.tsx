import { Menu } from './Menu'

export interface AddChoice {
  label: string
  onPick: () => void
}

/**
 * A "+ Add" menu with a short list of what can be added (a regular layer or a pad layer, a synth or a drum track).
 * Disabled at the limit, with the limit as its title.
 */
export function AddMenu({ id, label, choices, disabled, title }: { id: string; label: string; choices: AddChoice[]; disabled: boolean; title: string }) {
  return <Menu id={id} className="add-menu" label={`+ ${label}`} items={choices} disabled={disabled} title={disabled ? title : undefined} />
}
