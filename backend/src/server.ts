import { app } from './app.js';
import { config } from './config.js';
import { programarLimpieza } from './services/limpieza.js';

app.listen(config.PORT, () => console.log(`API en http://localhost:${config.PORT} (visión: ${config.VISION_PROVIDER})`));
programarLimpieza();
