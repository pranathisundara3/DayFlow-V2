import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AskDto, EmbedDto } from './rag.dto';
import { RagService } from './rag.service';

@Controller('rag')
@UseGuards(JwtAuthGuard)
export class RagController {
  constructor(private readonly rag: RagService) {}

  @Get('status')
  status() {
    return this.rag.status();
  }

  @Post('embed')
  embed(@CurrentUser() user: { sub: string }, @Body() dto: EmbedDto) {
    return this.rag.embed(user.sub, dto);
  }

  @Post('ask')
  ask(@CurrentUser() user: { sub: string }, @Body() dto: AskDto) {
    return this.rag.ask(user.sub, dto);
  }
}
