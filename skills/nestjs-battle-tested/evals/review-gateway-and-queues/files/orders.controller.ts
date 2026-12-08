import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Roles } from './roles.guard';
import { SetTimeout } from './timeout.interceptor';

@Controller('orders')
export class OrdersController {
  @Post()
  @Roles('member')
  create(@Body() body: { items: string[] }) {
    return { accepted: true, items: body.items };
  }

  @Get(':id/export')
  @SetTimeout(60_000)
  export(@Param('id') id: string) {
    return { id, status: 'exporting' };
  }

  @Post(':id/refund')
  refund(@Param('id') id: string) {
    return { id, refunded: true };
  }
}
