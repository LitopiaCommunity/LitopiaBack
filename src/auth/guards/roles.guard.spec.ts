import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { UserRole } from '../../models/users/user.entity';
import { Roles, STAFF_ROLES } from './roles.decorator';
import { RolesGuard } from './roles.guard';

@Controller('test')
@UseGuards(RolesGuard)
class TestController {
  @Get('staff')
  @Roles(...STAFF_ROLES)
  staff() {
    return 'staff';
  }

  @Get('members')
  @Roles(UserRole.LITOPIEN, UserRole.ACTIVE_LITOPIEN)
  members() {
    return 'members';
  }

  @Get('any')
  any() {
    return 'any';
  }
}

@Controller('founders')
@UseGuards(RolesGuard)
@Roles(UserRole.UNIQUE_GOD)
class FoundersController {
  @Get()
  list() {
    return 'founders';
  }

  @Get('gods')
  @Roles(UserRole.LITOGOD, UserRole.UNIQUE_GOD)
  gods() {
    return 'gods';
  }
}

describe('RolesGuard', () => {
  let app: INestApplication;
  let current: { role: UserRole } | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TestController, FoundersController],
    }).compile();
    app = moduleRef.createNestApplication();
    // Stands for the session and Passport middlewares of AppModule
    app.use((req, _res, next) => {
      req.user = current;
      req.isAuthenticated = () => !!current;
      next();
    });
    await app.init();
  });

  afterAll(() => app.close());

  const as = (role?: UserRole) => {
    current = role ? { role } : undefined;
    return request(app.getHttpServer());
  };

  it('answers 401 when nobody is logged in', async () => {
    await as().get('/test/staff').expect(401);
    await as().get('/test/any').expect(401);
  });

  it('lets an allowed role through', async () => {
    await as(UserRole.LITOGOD).get('/test/staff').expect(200, 'staff');
    await as(UserRole.UNIQUE_GOD).get('/test/staff').expect(200);
    await as(UserRole.ACTIVE_LITOPIEN).get('/test/members').expect(200);
  });

  it('answers 403 to another role', async () => {
    await as(UserRole.LITOPIEN).get('/test/staff').expect(403);
    await as(UserRole.GHOST).get('/test/members').expect(403);
    await as(UserRole.BAN).get('/test/members').expect(403);
  });

  it('lets any logged-in user through a route without @Roles', async () => {
    await as(UserRole.GHOST).get('/test/any').expect(200, 'any');
  });

  it('applies the roles of the controller, unless the route sets its own', async () => {
    await as(UserRole.UNIQUE_GOD).get('/founders').expect(200);
    await as(UserRole.LITOGOD).get('/founders').expect(403);
    await as(UserRole.LITOGOD).get('/founders/gods').expect(200);
  });
});
