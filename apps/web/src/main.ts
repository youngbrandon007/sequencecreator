import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import '@fontsource/ibm-plex-serif/600.css'
import '@fontsource/ibm-plex-serif/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource/ibm-plex-mono/700.css'
import { createApp } from 'vue'
import App from './App.vue'
import { reportRuntimeError } from './lib/runtime-error'
import { router } from './router'
import './styles/tokens.css'

const app = createApp(App)

app.config.errorHandler = (err) => {
  reportRuntimeError(err)
}

app.use(router).mount('#app')
