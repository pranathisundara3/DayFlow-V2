import { Body, Controller, Get, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { limit } from '../../common/throttle';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthService } from './auth.service';
import { ChangeEmailDto, ChangePasswordDto, LoginDto, RefreshTokenDto, RegisterDto, RequestPasswordResetDto, ResetPasswordDto } from './dto/auth.dto';

const REFRESH_COOKIE = 'refresh_token';
const REFRESH_COOKIE_PATH = '/api/auth';
const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle({ default: limit('REGISTER', 10, 60000) })
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { accessToken, refreshToken } = await this.auth.register(dto);
    this.setRefreshCookie(res, refreshToken);
    return this.tokenBody(req, accessToken, refreshToken);
  }

  @Throttle({ default: limit('LOGIN', 10, 60000) })
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { accessToken, refreshToken } = await this.auth.login(dto);
    this.setRefreshCookie(res, refreshToken);
    return this.tokenBody(req, accessToken, refreshToken);
  }

  @Throttle({ default: limit('GUEST', 20, 3600000) })
  @Post('guest')
  async guest(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { accessToken, refreshToken } = await this.auth.guest();
    this.setRefreshCookie(res, refreshToken);
    return this.tokenBody(req, accessToken, refreshToken);
  }

  @Throttle({ default: limit('REFRESH', 30, 60000) })
  @Post('refresh')
  async refresh(@Body() dto: RefreshTokenDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.readRefreshToken(req, dto);
    if (!token) throw new UnauthorizedException('Missing refresh token');
    const { accessToken, refreshToken } = await this.auth.refresh(token);
    this.setRefreshCookie(res, refreshToken);
    return this.tokenBody(req, accessToken, refreshToken);
  }

  @Post('logout')
  async logout(@Body() dto: RefreshTokenDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.readRefreshToken(req, dto);
    await this.auth.logout(token);
    res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
    return { success: true };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: { sub: string; email?: string }) {
    return user;
  }

  @Throttle({ default: limit('FORGOT', 5, 900000) })
  @Post('forgot-password')
  forgotPassword(@Body() dto: RequestPasswordResetDto) {
    return this.auth.requestPasswordReset(dto.email);
  }

  @Throttle({ default: limit('RESET', 10, 60000) })
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto.token, dto.newPassword);
  }

  @Patch('change-email')
  @UseGuards(JwtAuthGuard)
  changeEmail(@CurrentUser() user: { sub: string }, @Body() dto: ChangeEmailDto) {
    return this.auth.changeEmail(user.sub, dto);
  }

  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  changePassword(@CurrentUser() user: { sub: string }, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user.sub, dto);
  }

  private isNative(req: Request) {
    return req.headers['x-client'] === 'native';
  }

  // Native webviews (cross-site http origin) cannot store the cookie, so they also get the
  // token in the body. Web requests (no x-client header) are unchanged.
  private tokenBody(req: Request, accessToken: string, refreshToken: string) {
    return this.isNative(req) ? { accessToken, refreshToken } : { accessToken };
  }

  // Cookie first; body/header are honoured only for native clients and only without a cookie.
  private readRefreshToken(req: Request, dto?: RefreshTokenDto): string | undefined {
    const cookie = req.cookies?.[REFRESH_COOKIE];
    if (cookie || !this.isNative(req)) return cookie;
    const header = req.headers['x-refresh-token'];
    return dto?.refreshToken || (typeof header === 'string' && header ? header : undefined);
  }

  private setRefreshCookie(res: Response, token: string) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: REFRESH_COOKIE_PATH,
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
  }
}
