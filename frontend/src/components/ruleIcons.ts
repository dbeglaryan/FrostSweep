import { Archive, FileText, Film, Folder, Image, Music, Package, type LucideIcon } from 'lucide-react';

// The icons of section 3.7, by today's rule names and by those the design gives them later (E8).
const ICONS = new Map<string, LucideIcon>([
  ['image', Image], ['images', Image], ['documents', FileText], ['setup_files', Package], ['installers', Package],
  ['compressed_files', Archive], ['archives', Archive], ['video', Film], ['videos', Film], ['music', Music],
]);

/** The icon of a rule, by its name. A rule of the person's own gets a folder. */
export function ruleIcon(rule: string | undefined): LucideIcon {
  return (rule !== undefined && ICONS.get(rule)) || Folder;
}
