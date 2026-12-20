import { Controller, Get, Header, Param, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/auth';
import { ShareMetadataDto } from './dto/share.dto';
import { renderSharePage, SHARE_PAGE_CSP } from './share-html';
import { ShareKind, ShareService } from './share.service';

/** `GET /api/v1/share/*` – link-preview metadata for the mobile app and web clients. */
@ApiTags('Share')
@Controller('share')
export class ShareApiController {
  constructor(private readonly share: ShareService) {}

  @Public()
  @Get('user/:username')
  @ApiOperation({ summary: 'Share metadata of a profile (generic when not publicly visible)' })
  @ApiOkResponse({ type: ShareMetadataDto })
  user(@Param('username') username: string) {
    return this.share.user(username);
  }

  @Public()
  @Get('video/:id')
  @ApiOperation({ summary: 'Share metadata of a video (generic when not publicly visible)' })
  @ApiOkResponse({ type: ShareMetadataDto })
  video(@Param('id') id: string) {
    return this.share.video(id);
  }

  @Public()
  @Get('project/:id')
  @ApiOperation({ summary: 'Share metadata of a project (generic when not publicly visible)' })
  @ApiOkResponse({ type: ShareMetadataDto })
  project(@Param('id') id: string) {
    return this.share.project(id);
  }
}

/**
 * Unversioned, unprefixed public pages (see `UNPREFIXED_ROUTES`): HTML landing pages with OpenGraph/Twitter
 * tags and the `.well-known` association files for universal/app links.
 */
@ApiExcludeController()
@Controller({ version: VERSION_NEUTRAL })
export class SharePagesController {
  constructor(private readonly share: ShareService) {}

  @Public()
  @Get('u/:username')
  async userPage(@Param('username') username: string, @Res() res: Response) {
    this.send(res, 'user', await this.share.user(username));
  }

  @Public()
  @Get('v/:id')
  async videoPage(@Param('id') id: string, @Res() res: Response) {
    this.send(res, 'video', await this.share.video(id));
  }

  @Public()
  @Get('p/:id')
  async projectPage(@Param('id') id: string, @Res() res: Response) {
    this.send(res, 'project', await this.share.project(id));
  }

  @Public()
  @Get('.well-known/assetlinks.json')
  @Header('Content-Type', 'application/json')
  @Header('Cache-Control', 'public, max-age=3600')
  assetLinks() {
    return this.share.assetLinks();
  }

  @Public()
  @Get('.well-known/apple-app-site-association')
  @Header('Content-Type', 'application/json')
  @Header('Cache-Control', 'public, max-age=3600')
  appleAppSiteAssociation() {
    return this.share.appleAppSiteAssociation();
  }

  private send(res: Response, type: ShareKind, meta: Awaited<ReturnType<ShareService['user']>>) {
    const stores = this.share.storeUrls();
    const generic = this.share.isGeneric(meta);
    res
      .status(200)
      .type('text/html; charset=utf-8')
      .setHeader('Content-Security-Policy', SHARE_PAGE_CSP)
      .setHeader('Cache-Control', 'public, max-age=60')
      .send(
        renderSharePage({
          ...meta,
          type,
          generic,
          androidStoreUrl: stores.android,
          iosStoreUrl: stores.ios,
        }),
      );
  }
}
