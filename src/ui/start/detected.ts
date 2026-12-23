/** Where a file can be opened: a drop zone of a tool, or the graph-image reader for a tool. */
export type Destination =
  | 'xrd'
  | 'cif'
  | 'ftir'
  | 'uvvis'
  | 'tga'
  | 'dsc'
  | 'kinetics'
  | 'particles'
  | 'saed'
  | 'image-xrd'
  | 'image-ftir'
  | 'image-uvvis'
  | 'image-thermal';

export interface Match {
  to: Destination;
  /** One sentence saying why the file fits there. */
  reason: string;
}

/** What a dropped file is, as far as its content says. */
export interface Detected {
  /** What was found, when it is not sure; or why no tool can use the file. */
  what: string;
  /** True when the file belongs to one place without doubt (`matches[0]`, or its session). */
  sure: boolean;
  /** The places it may belong to, the likeliest first; empty when no tool reads it. */
  matches: Match[];
  /** Other places that could still open it, offered without a reason. */
  others?: Destination[];
  /** Kind of saved session, for example "xrd-session". */
  session?: string;
}
