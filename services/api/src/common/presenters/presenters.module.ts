import { Global, Module } from '@nestjs/common';
import { UserMiniPresenter } from './user-mini.presenter';
import { UserPresenter } from './user.presenter';

@Global()
@Module({
  providers: [UserPresenter, UserMiniPresenter],
  exports: [UserPresenter, UserMiniPresenter],
})
export class PresentersModule {}
