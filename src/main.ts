import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Behind Traefik (one hop), which ends TLS: req.secure comes from X-Forwarded-Proto.
  // Without this the `secure` session cookie is never set in production.
  app.set('trust proxy', 1);
  // On SIGTERM (a deployment): ends the open streams and saves the last statistics
  app.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('Litopia API')
    .setDescription(
      'This is the Litopia API an api made to manange player of litopia an lot more !',
    )
    .setVersion('1.0')
    .setLicense('AGPL-3.0', 'https://www.gnu.org/licenses/agpl-3.0.html')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  app.useGlobalPipes(new ValidationPipe());

  await app.listen(app.get(ConfigService).get('APP_PORT'));
}
bootstrap();
