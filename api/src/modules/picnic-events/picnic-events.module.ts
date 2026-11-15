import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PicnicEventsController } from './picnic-events.controller';
import { PicnicEventsService } from './picnic-events.service';
import { PicnicEvent, PicnicEventSchema } from 'src/common/database/schemas/picnic-events.schema';
import { GoogleReviewsCache, GoogleReviewsCacheSchema } from 'src/common/database/schemas/google-reviews-cache.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PicnicEvent.name, schema: PicnicEventSchema },
      { name: GoogleReviewsCache.name, schema: GoogleReviewsCacheSchema },
    ])
  ],
  controllers: [PicnicEventsController],
  providers: [PicnicEventsService],
})
export class PicnicEventsModule { }