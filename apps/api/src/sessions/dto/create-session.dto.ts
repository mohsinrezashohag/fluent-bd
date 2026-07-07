import { IsIn, IsOptional, IsUUID } from 'class-validator';

export class CreateSessionDto {
  @IsUUID()
  tutorId!: string;

  @IsOptional()
  @IsUUID()
  trackId?: string;

  @IsIn(['video', 'audio'])
  mode!: 'video' | 'audio';
}
