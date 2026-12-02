export class SessionResponseDto {
  code!: string;
  viewCode!: string;
  title!: string | null;
  createdAt!: Date;
  lastActiveAt!: Date;
}

/** Public lookup for a stage-display / view link — never includes the edit code. */
export class ViewSessionResponseDto {
  viewCode!: string;
  title!: string | null;
  createdAt!: Date;
  lastActiveAt!: Date;
}
