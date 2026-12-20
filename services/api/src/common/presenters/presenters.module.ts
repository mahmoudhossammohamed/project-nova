import { Global, Module } from '@nestjs/common';
import { UserPresenter } from './user.presenter';

@Global()
@Module({
  providers: [UserPresenter],
  exports: [UserPresenter],
})
export class PresentersModule {}
