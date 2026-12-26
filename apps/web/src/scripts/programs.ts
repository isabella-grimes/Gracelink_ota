/**
 * Shader programs. All of them are handed to the browser first and only then asked about, so that it can compile them
 * side by side; and where the browser can tell when it is ready, nothing waits for that: the page can be used meanwhile.
 */
export function programs(gl: WebGL2RenderingContext, name: string) {
  const all: Array<[WebGLProgram, WebGLShader[]]> = [];
  const aside = gl.getExtension('KHR_parallel_shader_compile');
  return {
    add(vertex: string, fragment: string): WebGLProgram {
      const p = gl.createProgram()!;
      const shaders = ([[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const).map(([type, src]) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s; });
      gl.linkProgram(p);
      all.push([p, shaders]);
      return p;
    },
    /** Whether they all work, once that is known. */
    async ready(): Promise<boolean> {
      if (aside) while (!gl.isContextLost() && !all.every(([p]) => gl.getProgramParameter(p, aside.COMPLETION_STATUS_KHR))) await new Promise((r) => { setTimeout(r, 20); });
      return !gl.isContextLost() && all.every(([p, shaders]) => {
        if (gl.getProgramParameter(p, gl.LINK_STATUS)) return true;
        console.warn(`${name}:`, gl.getProgramInfoLog(p), ...shaders.map((s) => gl.getShaderInfoLog(s)));
        return false;
      });
    },
  };
}
