import { app } from './app.js';
import { config } from './config.js';

app.listen(config.PORT, () => console.log(`API en http://localhost:${config.PORT} (visión: ${config.VISION_PROVIDER})`));
