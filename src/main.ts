// Primeiro de tudo: o Sentry precisa carregar antes dos outros módulos
import './instrument';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const isProduction = config.get<string>('NODE_ENV') === 'production';

  // No SIGTERM (deploy ou reinício no Railway) o Nest fecha o servidor e chama os
  // onModuleDestroy: o Prisma encerra as conexões em vez de cortá-las no meio
  app.enableShutdownHooks();

  app.set('trust proxy', 1);
  app.use(helmet());

  app.enableCors({
    // O FRONTEND_URL e, se houver, os endereços extras do CORS_ORIGINS
    origin: [
      config.get<string>('FRONTEND_URL', 'http://localhost:3000'),
      ...config.get<string[]>('CORS_ORIGINS', []),
    ],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Documentação só fora de produção: em produção ela expunha todas as rotas e DTOs
  if (!isProduction) {
    const swagger = new DocumentBuilder()
      .setTitle('Capiconta API')
      .setDescription('API de controle financeiro pessoal')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup(
      'api/docs',
      app,
      SwaggerModule.createDocument(app, swagger),
    );
  }

  const port = config.get<number>('PORT', 3333);
  await app.listen(port, '0.0.0.0');

  console.log(`Capiconta API em http://localhost:${port}/api/v1`);
  if (!isProduction) console.log(`Swagger em http://localhost:${port}/api/docs`);
}

void bootstrap();