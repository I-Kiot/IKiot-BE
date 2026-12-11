import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CustomerService } from './customers.service';
import { CustomerDebtCollectionService } from './customer-debt-collection.service';
import { CustomerChanges } from './customers.change-template';
import { EmitsChange } from '../../common/realtime/emits-change.decorator';
import {
  CollectCustomerDebtDto,
  QueryCustomerDebtEntryDto,
} from './dto/customer-debt.dto';
import {
  CreateCustomerDto,
  DeleteManyCustomersDto,
  QueryCustomerDto,
  UpdateCustomerDto,
} from './dto/customer.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { requireTenantId } from '../../common/utils/tenant-scope';
import type { AuthUser } from '../../common/types/auth-user.type';

/** Controller khách hàng. */
@ApiTags('customers')
@ApiBearerAuth('bearer')
@Controller('customers')
export class CustomerController {
  constructor(
    private readonly service: CustomerService,
    private readonly debt: CustomerDebtCollectionService,
  ) {}

  @Permissions('customers', 'create')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCustomerDto) {
    return this.service.create(requireTenantId(user), dto);
  }

  @Permissions('customers', 'read')
  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryCustomerDto) {
    return this.service.findAll(requireTenantId(user), query);
  }

  /** Xoá mềm hàng loạt. Khai báo trên `:id` để `DELETE /customers` không bị đọc thành id. */
  @Permissions('customers', 'delete')
  @Delete()
  removeMany(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteManyCustomersDto,
  ) {
    return this.service.removeMany(requireTenantId(user), dto.ids);
  }

  @Permissions('customers', 'read')
  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(requireTenantId(user), id);
  }

  /** Thu nợ khách: thu cho một đơn hoặc theo thứ tự đơn giao sớm nhất. */
  @Permissions('customers', 'collect_debt')
  @EmitsChange(CustomerChanges.debtPaid)
  @Post(':id/debt-payments')
  @HttpCode(HttpStatus.OK)
  collectDebt(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CollectCustomerDebtDto,
  ) {
    return this.debt.collect(requireTenantId(user), user, id, dto);
  }

  /** Sổ nợ của khách, mới nhất trước. */
  @Permissions('customers', 'read')
  @Get(':id/debt-entries')
  debtEntries(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: QueryCustomerDebtEntryDto,
  ) {
    return this.debt.entries(requireTenantId(user), id, query);
  }

  /** Đơn còn nợ của khách, đơn giao sớm nhất trước. */
  @Permissions('customers', 'read')
  @Get(':id/debt-orders')
  debtOrders(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.debt.debtOrders(requireTenantId(user), id);
  }

  @Permissions('customers', 'update')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.service.update(requireTenantId(user), id, dto);
  }

  @Permissions('customers', 'delete')
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(requireTenantId(user), id);
  }
}
