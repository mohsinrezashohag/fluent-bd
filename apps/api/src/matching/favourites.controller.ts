import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { AddFavouriteDto } from './dto/add-favourite.dto';
import { TutorCardViewDto } from './dto/matching.response.dto';
import { FavouritesService } from './favourites.service';
import type { TutorCardView } from './tutor-card';

/** A learner's favourite tutors (TD §3.2). Keyed by the authenticated user (§7). */
@ApiTags('matching')
@ApiBearerAuth()
@Controller('favourites')
@UseGuards(JwtAuthGuard)
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @ApiOperation({ summary: 'Add a tutor to the learner favourites.' })
  @ApiNoContentResponse()
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  async add(@CurrentUser() user: RequestUser, @Body() dto: AddFavouriteDto): Promise<void> {
    await this.favourites.add(user.id, dto.tutorId);
  }

  @ApiOperation({ summary: 'Remove a tutor from the learner favourites.' })
  @ApiNoContentResponse()
  @Delete(':tutorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('tutorId', new ParseUUIDPipe()) tutorId: string,
  ): Promise<void> {
    await this.favourites.remove(user.id, tutorId);
  }

  @ApiOperation({ summary: "List the learner's favourite tutors." })
  @ApiEnvelope(TutorCardViewDto, { isArray: true })
  @Get()
  async list(@CurrentUser() user: RequestUser): Promise<ApiResponse<TutorCardView[]>> {
    return { data: await this.favourites.list(user.id) };
  }
}
