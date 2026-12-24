import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { TicketService } from './tickets.service';
import { CreateTicketDto, ReplyTicketDto } from './dto/ticket.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OwnerOrAdminGuard } from '../../common/guards/owner-or-admin.guard';
import { requireTenantId } from '../../common/utils/tenant-scope';
import type { AuthUser } from '../../common/types/auth-user.type';

/** Route ticket cho shop. */
// Chỉ chủ shop (2026-12-04): phản ánh là kênh giữa chủ shop và iKiot, nhân viên không gửi hay xem. Không dùng
// `@Permissions('tickets', …)`: chủ shop vốn qua mọi quyền, còn role nào đã tick các ô đó (FE từng tự thêm chúng vào
// mọi role) thì vẫn chạm được. ADMIN qua guard vì `GET/DELETE /tickets/:id` dùng chung với console admin.
@ApiTags('tickets')
@ApiBearerAuth('bearer')
@UseGuards(OwnerOrAdminGuard)
@Controller('tickets')
export class TicketController {
  constructor(private readonly service: TicketService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTicketDto) {
    return this.service.create(requireTenantId(user), user, dto);
  }

  /** Khai báo trước `:id`: Nest khớp route theo thứ tự khai báo, nên segment cố định phải đứng trước. */
  @Get('my')
  findMine(@CurrentUser() user: AuthUser) {
    return this.service.findMine(requireTenantId(user));
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/my-reply')
  replyMine(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReplyTicketDto,
  ) {
    return this.service.replyMine(requireTenantId(user), user, id, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.findOne(user, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.remove(user, id);
  }
}
