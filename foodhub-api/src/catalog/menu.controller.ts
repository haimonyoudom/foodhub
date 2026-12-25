import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
} from '@nestjs/common';

import { MenuService } from './menu.service.js';
import { Redis } from 'ioredis';

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
@Controller('v1/restaurants/:rid/menu')
export class MenuController {
  constructor(private readonly menus: MenuService) {}

 @Get()
async get(@Param('rid', ParseIntPipe) rid: number) {
  const key = `menu:${rid}`;
  const lock = `lock:${key}`;
  for (;;) {
    const cached = await redis.get(key);
    if (cached) return JSON.parse(cached);
    if (await redis.set(lock, '1', 'EX', 5, 'NX') === 'OK') break;
    await sleep(50); // another request is rebuilding
  }
  try {
    const again = await redis.get(key); // may have just been filled
    if (again) return JSON.parse(again);
    console.log('cache miss', rid);
    const menu = await this.menus.loadMenuFromDb(rid);
    await redis.set(key, JSON.stringify(menu), 'EX', 60 + Math.floor(Math.random() * 30));
    return menu;
  } finally {
    await redis.del(lock);
  }
}

  @Put()
  async update(
    @Param('rid', ParseIntPipe) rid: number,
    @Body() body: { item: string; priceCents: number },
  ) {
    await this.menus.updatePrice(rid, body.item, body.priceCents);
    await redis.del(`menu:${rid}`);

    return { ok: true };
  }
}
