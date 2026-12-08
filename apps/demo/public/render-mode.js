(function () {
  try {
    var canvas = document.createElement('canvas');
    var gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return;
    var ext = gl.getExtension('WEBGL_debug_renderer_info');
    var name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    var lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    if (/swiftshader|llvmpipe|software|basic render/i.test(name)) {
      document.documentElement.setAttribute('data-render-mode', 'lite');
    }
  } catch {
    /* Probe is best-effort; a blocked WebGL context just keeps full mode. */
  }
})();
