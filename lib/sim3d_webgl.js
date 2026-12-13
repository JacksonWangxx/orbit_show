/* ==========================================================================
 * Orbit Show — WebGL 3D Aerospace Simulation Engine (Three.js r160)
 * 1. Google Earth / Google Maps Multi-Zoom Spherical Slippy-Tile 3D Globe
 * 2. High-Precision Space-Frame Cassegrain Parabolic Ground-Station Antenna
 * ========================================================================== */
(function () {
  'use strict';
  if (typeof THREE === 'undefined') return;

  const DEG_R = Math.PI / 180;
  const RAD_D = 180 / Math.PI;
  const TAU_R = Math.PI * 2;
  const clampV = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // =========================================================================
  // 辅助：合并多根 3D 圆柱钢管为单一 BufferGeometry（1 次 Draw Call 渲染数百根空间桁架杆）
  // =========================================================================
  function buildMergedTubeTruss(segments, radialSegs) {
    const rSeg = radialSegs || 6;
    const positions = [];
    const normals = [];
    const indices = [];
    let vOffset = 0;

    const upRef = new THREE.Vector3(0, 1, 0);
    const altRef = new THREE.Vector3(1, 0, 0);
    const dir = new THREE.Vector3();
    const u = new THREE.Vector3();
    const v = new THREE.Vector3();

    for (let s = 0; s < segments.length; s++) {
      const seg = segments[s];
      const ax = seg[0], ay = seg[1], az = seg[2];
      const bx = seg[3], by = seg[4], bz = seg[5];
      const rad = seg[6];
      dir.set(bx - ax, by - ay, bz - az);
      const len = dir.length();
      if (len < 1e-5) continue;
      dir.divideScalar(len);

      const ref = Math.abs(dir.y) > 0.92 ? altRef : upRef;
      u.crossVectors(ref, dir).normalize();
      v.crossVectors(dir, u).normalize();

      for (let ring = 0; ring < 2; ring++) {
        const px = ring === 0 ? ax : bx;
        const py = ring === 0 ? ay : by;
        const pz = ring === 0 ? az : bz;
        for (let k = 0; k < rSeg; k++) {
          const th = (k / rSeg) * TAU_R;
          const ct = Math.cos(th), st = Math.sin(th);
          const nx = u.x * ct + v.x * st;
          const ny = u.y * ct + v.y * st;
          const nz = u.z * ct + v.z * st;
          positions.push(px + nx * rad, py + ny * rad, pz + nz * rad);
          normals.push(nx, ny, nz);
        }
      }

      for (let k = 0; k < rSeg; k++) {
        const k1 = (k + 1) % rSeg;
        const a0 = vOffset + k;
        const a1 = vOffset + k1;
        const b0 = vOffset + rSeg + k;
        const b1 = vOffset + rSeg + k1;
        indices.push(a0, b0, a1, a1, b0, b1);
      }
      vOffset += rSeg * 2;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geom.setIndex(indices);
    return geom;
  }

  // =========================================================================
  // 地理球面坐标 (lat°, lon°, r) → Three.js 世界坐标 (+Y 北极, +Z 本初子午线, +X 东经90°)
  // =========================================================================
  function latLonToVec3(latDeg, lonDeg, r, out) {
    const phi = latDeg * DEG_R;
    const lam = lonDeg * DEG_R;
    const cp = Math.cos(phi);
    const target = out || new THREE.Vector3();
    return target.set(
      r * cp * Math.sin(lam),
      r * Math.sin(phi),
      r * cp * Math.cos(lam)
    );
  }

  function mercatorYToLat(y, nTiles) {
    const n = Math.PI - (2 * Math.PI * y) / nTiles;
    return Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))) * RAD_D;
  }

  function latLonToTileXY(latDeg, lonDeg, z) {
    const n = 1 << z;
    const lat = clampV(latDeg, -85.05, 85.05) * DEG_R;
    const x = Math.floor(((lonDeg + 180) / 360) * n);
    const y = Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n);
    return { x: ((x % n) + n) % n, y: clampV(y, 0, n - 1) };
  }

  // =========================================================================
  // PART 1: Google Maps / Google Earth 多级球面瓦片流式 WebGL 3D 地球
  // =========================================================================
  const MAP_LAYERS = {
    ghybrid: {
      name: 'Google 混合卫星',
      url: (z, x, y) => `https://mt${(x + y) & 3}.google.com/vt/lyrs=y&hl=zh-CN&gl=CN&x=${x}&y=${y}&z=${z}`,
      fallback: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    },
    gsat: {
      name: 'Google 纯享卫星',
      url: (z, x, y) => `https://mt${(x + y) & 3}.google.com/vt/lyrs=s&hl=zh-CN&x=${x}&y=${y}&z=${z}`,
      fallback: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    },
    gterrain: {
      name: 'Google 三维地形',
      url: (z, x, y) => `https://mt${(x + y) & 3}.google.com/vt/lyrs=p&hl=zh-CN&gl=CN&x=${x}&y=${y}&z=${z}`,
      fallback: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
    },
    esri: {
      name: 'ESRI 高分航拍',
      url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
      fallback: null,
    },
    nasa: {
      name: 'NASA 离线昼夜',
      url: null,
      fallback: null,
    },
  };

  const GW = {
    ready: false,
    failed: false,
    renderer: null,
    scene: null,
    camera: null,
    sunLight: null,
    ambientLight: null,
    earthGroup: null,
    baseMesh: null,
    nightMesh: null,
    cloudMesh: null,
    atmoMesh: null,
    gridGroup: null,
    tileGroup: null,
    orbitBackLine: null,
    orbitLine: null,
    passArcLine: null,
    groundTrackLine: null,
    curtainMesh: null,
    footprintLine: null,
    footprintMesh: null,
    stationGroup: null,
    satGroup: null,
    nadirCone: null,
    nadirLine: null,
    nadirRing: null,
    rfLinkLine: null,
    rfPulses: [],
    layer: 'ghybrid',
    terminatorOn: false,
    currentZ: 3,
    tileCache: new Map(),     // key "layer|z|x|y" -> { mesh, tex, status, lastUsed, z }
    loadingCount: 0,
    tileQueue: [],
    lastTileKey: '',
    maxAniso: 4,
  };

  // 生成程序化透明大气旋涡云层纹理（供 WebGL 云壳球使用，100% 离线零网络依赖）
  function makeCloudCanvasTexture() {
    const W = 1024, H = 512;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;

    const h3 = (ix, iy, iz) => {
      let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 1274126177)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    const n3 = (x, y, z) => {
      const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const fx = x - ix, fy = y - iy, fz = z - iz;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
      const x00 = h3(ix, iy, iz) + (h3(ix + 1, iy, iz) - h3(ix, iy, iz)) * ux;
      const x10 = h3(ix, iy + 1, iz) + (h3(ix + 1, iy + 1, iz) - h3(ix, iy + 1, iz)) * ux;
      const x01 = h3(ix, iy, iz + 1) + (h3(ix + 1, iy, iz + 1) - h3(ix, iy, iz + 1)) * ux;
      const x11 = h3(ix, iy + 1, iz + 1) + (h3(ix + 1, iy + 1, iz + 1) - h3(ix, iy + 1, iz + 1)) * ux;
      return (x00 + (x10 - x00) * uy) + ((x01 + (x11 - x01) * uy) - (x00 + (x10 - x00) * uy)) * uz;
    };
    const fbm = (x, y, z) => 0.52 * n3(x, y, z) + 0.26 * n3(x * 2.1, y * 2.1, z * 2.1) +
                             0.14 * n3(x * 4.3, y * 4.3, z * 4.3) + 0.08 * n3(x * 8.7, y * 8.7, z * 8.7);

    for (let y = 0; y < H; y++) {
      const phi = (90 - ((y + 0.5) / H) * 180) * DEG_R;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      for (let x = 0; x < W; x++) {
        const lam = (((x + 0.5) / W) * 360 - 180) * DEG_R;
        const sx = cp * Math.cos(lam), sy = sp, sz = cp * Math.sin(lam);
        const warp = fbm(sx * 2.5 - 3.1, sy * 3.4 + 1.7, sz * 2.5 + 6.2);
        const c = fbm(sx * 4.0 + warp * 1.35, sy * 5.6 + warp * 0.85, sz * 4.0 - warp * 1.25);
        const a = clampV((c - 0.49) * 2.75, 0, 1);
        const alpha = Math.round(a * a * (3 - 2 * a) * 215);
        const idx = (y * W + x) * 4;
        d[idx] = 248; d[idx + 1] = 252; d[idx + 2] = 255; d[idx + 3] = alpha;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    return tex;
  }

  // 构建 3D 航天器网格（金色 MLI 载荷舱 + 双翼蓝色多节光伏电池阵 + 测控天线）
  function createSpacecraftMesh() {
    const g = new THREE.Group();
    const busMat = new THREE.MeshStandardMaterial({
      color: 0xf5b027, roughness: 0.32, metalness: 0.78, emissive: 0x3b2504, emissiveIntensity: 0.35,
    });
    const bus = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.018, 0.028), busMat);
    g.add(bus);

    const dishMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.3 });
    const miniDish = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.007, 16, 1, true), dishMat);
    miniDish.rotation.x = Math.PI / 2;
    miniDish.position.set(0, 0, 0.017);
    g.add(miniDish);

    const panelMat = new THREE.MeshStandardMaterial({
      color: 0x1d6fd8, roughness: 0.25, metalness: 0.55, emissive: 0x0a2e66, emissiveIntensity: 0.45,
    });
    const yokeMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.4, metalness: 0.6 });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0014, 0.105, 8), yokeMat);
    bar.rotation.z = Math.PI / 2;
    g.add(bar);

    for (const s of [-1, 1]) {
      for (let k = 0; k < 2; k++) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.0012, 0.014), panelMat);
        p.position.set(s * (0.024 + k * 0.023), 0, 0);
        g.add(p);
      }
    }
    return g;
  }

  function initGlobeWGL() {
    if (GW.ready || GW.failed) return GW.ready;
    const cv = document.getElementById('globeCanvas');
    if (!cv) return false;
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: cv,
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      GW.renderer = renderer;
      GW.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 4);
    } catch (e) {
      GW.failed = true;
      return false;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x030814);
    GW.scene = scene;

    const camera = new THREE.PerspectiveCamera(38, 1.4, 0.006, 40);
    GW.camera = camera;

    // 深空星野粒子层
    const starPos = new Float32Array(1200 * 3);
    const starCol = new Float32Array(1200 * 3);
    let seed = 13579;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    for (let i = 0; i < 1200; i++) {
      const th = rnd() * TAU_R;
      const ph = Math.acos(2 * rnd() - 1);
      const r = 14 + rnd() * 10;
      starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      starPos[i * 3 + 1] = r * Math.cos(ph);
      starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const tint = rnd();
      starCol[i * 3] = tint < 0.25 ? 1.0 : 0.85;
      starCol[i * 3 + 1] = 0.92;
      starCol[i * 3 + 2] = tint > 0.6 ? 1.0 : 0.88;
    }
    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeom.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starMat = new THREE.PointsMaterial({ size: 0.055, vertexColors: true, transparent: true, opacity: 0.82 });
    scene.add(new THREE.Points(starGeom, starMat));

    // 光照系统（默认谷歌地球清晰照明，也可切换真实太阳晨昏阴影）
    const amb = new THREE.AmbientLight(0xdbeafe, 2.35);
    const sun = new THREE.DirectionalLight(0xfff8eb, 1.45);
    sun.position.set(4, 2, 4);
    scene.add(amb);
    scene.add(sun);
    GW.ambientLight = amb;
    GW.sunLight = sun;

    const earthGroup = new THREE.Group();
    scene.add(earthGroup);
    GW.earthGroup = earthGroup;

    // 1. 本地高清 NASA Blue Marble 地球基底球（rotation.y = -π/2 与 latLonToVec3 严格重合）
    const loader = new THREE.TextureLoader();
    const assets = window.EARTH_ASSETS || {};
    const dayTex = assets.day ? loader.load(assets.day) : null;
    const bumpTex = assets.bump ? loader.load(assets.bump) : null;
    const nightTex = assets.night ? loader.load(assets.night) : null;
    const waterTex = assets.water ? loader.load(assets.water) : null;
    if (dayTex) { dayTex.colorSpace = THREE.SRGBColorSpace; dayTex.anisotropy = GW.maxAniso; }
    if (nightTex) { nightTex.colorSpace = THREE.SRGBColorSpace; nightTex.anisotropy = GW.maxAniso; }

    const baseMat = new THREE.MeshPhongMaterial({
      map: dayTex,
      bumpMap: bumpTex,
      bumpScale: 0.016,
      specularMap: waterTex,
      specular: new THREE.Color(0x2a5c8a),
      shininess: 22,
    });
    const baseMesh = new THREE.Mesh(new THREE.SphereGeometry(1.0, 96, 64), baseMat);
    baseMesh.rotation.y = -Math.PI / 2;
    earthGroup.add(baseMesh);
    GW.baseMesh = baseMesh;

    // 夜半球城市群灯光叠加球（仅在背光半球柔和点亮黄金城市群）
    if (nightTex) {
      const nightMat = new THREE.ShaderMaterial({
        uniforms: {
          uNightTex: { value: nightTex },
          uSunDir: { value: new THREE.Vector3(1, 0, 0) },
          uStrength: { value: 0.0 },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vWorldNormal;
          void main() {
            vUv = uv;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uNightTex;
          uniform vec3 uSunDir;
          uniform float uStrength;
          varying vec2 vUv;
          varying vec3 vWorldNormal;
          void main() {
            if (uStrength <= 0.001) discard;
            float ndl = dot(normalize(vWorldNormal), normalize(uSunDir));
            float nightMask = smoothstep(0.10, -0.22, ndl);
            if (nightMask <= 0.005) discard;
            vec3 c = texture2D(uNightTex, vUv).rgb;
            vec3 warm = vec3(1.0, 0.84, 0.48) * pow(c, vec3(1.25)) * 1.75;
            float a = clamp(max(warm.r, max(warm.g, warm.b)) * nightMask * uStrength, 0.0, 0.95);
            gl_FragColor = vec4(warm, a);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const nightMesh = new THREE.Mesh(new THREE.SphereGeometry(1.0032, 80, 56), nightMat);
      nightMesh.rotation.y = -Math.PI / 2;
      nightMesh.renderOrder = 32;
      earthGroup.add(nightMesh);
      GW.nightMesh = nightMesh;
    }

    // 2. 谷歌地图 / ESRI 多级球面瓦片组
    const tileGroup = new THREE.Group();
    earthGroup.add(tileGroup);
    GW.tileGroup = tileGroup;

    // 3. 精细球面经纬参考线（微透明，辅助空间定向）
    const gridGroup = new THREE.Group();
    const gridMat = new THREE.LineBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.11, depthWrite: false });
    const eqMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.24, depthWrite: false });
    for (let lat = -60; lat <= 60; lat += 30) {
      const pts = [];
      for (let lon = -180; lon <= 180; lon += 4) pts.push(latLonToVec3(lat, lon, 1.0035));
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lat === 0 ? eqMat : gridMat);
      ln.renderOrder = 33;
      gridGroup.add(ln);
    }
    for (let lon = -180; lon < 180; lon += 30) {
      const pts = [];
      for (let lat = -84; lat <= 84; lat += 4) pts.push(latLonToVec3(lat, lon, 1.0035));
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat);
      ln.renderOrder = 33;
      gridGroup.add(ln);
    }
    earthGroup.add(gridGroup);
    GW.gridGroup = gridGroup;

    // 4. 3D 大气旋涡云层球壳
    const cloudTex = makeCloudCanvasTexture();
    const cloudMat = new THREE.MeshLambertMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(1.012, 72, 48), cloudMat);
    cloudMesh.rotation.y = -Math.PI / 2;
    cloudMesh.renderOrder = 35;
    earthGroup.add(cloudMesh);
    GW.cloudMesh = cloudMesh;

    // 5. 谷歌地球级瑞利散射菲涅尔大气辉光层（外日冕 + 边缘蓝色大气散射）
    const atmoMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x38bdf8) },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float rim = pow(clamp(0.72 - dot(vNormal, vViewDir), 0.0, 1.0), 2.8);
          gl_FragColor = vec4(uColor, rim * 0.78);
        }
      `,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const atmoMesh = new THREE.Mesh(new THREE.SphereGeometry(1.095, 72, 48), atmoMat);
    earthGroup.add(atmoMesh);
    GW.atmoMesh = atmoMesh;

    // 6. 3D 空间轨道、过境光幕、地面站可视圈、航天器与天地射频波束
    GW.orbitLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.52 })
    );
    scene.add(GW.orbitLine);

    GW.passArcLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ vertexColors: true, linewidth: 2 })
    );
    scene.add(GW.passArcLine);

    GW.groundTrackLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: 0xfacc15, dashSize: 0.018, gapSize: 0.012, transparent: true, opacity: 0.85 })
    );
    GW.groundTrackLine.renderOrder = 38;
    scene.add(GW.groundTrackLine);

    GW.curtainMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    GW.curtainMesh.renderOrder = 36;
    scene.add(GW.curtainMesh);

    // 地面站信标与可视足迹环
    GW.footprintLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: 0x7dd3fc, dashSize: 0.022, gapSize: 0.014, transparent: true, opacity: 0.82 })
    );
    GW.footprintLine.renderOrder = 37;
    scene.add(GW.footprintLine);

    const stGroup = new THREE.Group();
    const stCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.011, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    const stHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.015, 0.024, 32),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false })
    );
    stGroup.add(stCore, stHalo);
    stGroup.visible = false;
    scene.add(stGroup);
    GW.stationGroup = stGroup;

    // 航天器、对地传感器锥与天地射频通联线
    const satMesh = createSpacecraftMesh();
    satMesh.visible = false;
    scene.add(satMesh);
    GW.satGroup = satMesh;

    GW.nadirCone = new THREE.Mesh(
      new THREE.ConeGeometry(1, 1, 28, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xa78bfa, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    GW.nadirCone.visible = false;
    GW.nadirCone.renderOrder = 39;
    scene.add(GW.nadirCone);

    GW.nadirLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: 0xe9d5ff, dashSize: 0.012, gapSize: 0.009, transparent: true, opacity: 0.9 })
    );
    GW.nadirLine.visible = false;
    scene.add(GW.nadirLine);

    GW.rfLinkLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.95 })
    );
    GW.rfLinkLine.visible = false;
    scene.add(GW.rfLinkLine);

    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(
        new THREE.SphereGeometry(0.0065, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0x6ee7b7 })
      );
      p.visible = false;
      scene.add(p);
      GW.rfPulses.push(p);
    }

    GW.ready = true;
    return true;
  }

  // 构建单块 Web Mercator 球面贴合瓦片网格 (z, x, y)
  function buildSphericalTileGeometry(z, x, y) {
    const seg = z <= 2 ? 12 : 8;
    const nTiles = 1 << z;
    const rTile = 1.0005 + z * 0.00018;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const tmp = new THREE.Vector3();

    for (let iy = 0; iy <= seg; iy++) {
      const latDeg = mercatorYToLat(y + iy / seg, nTiles);
      const vCoord = 1 - iy / seg;
      for (let ix = 0; ix <= seg; ix++) {
        const lonDeg = ((x + ix / seg) / nTiles) * 360 - 180;
        latLonToVec3(latDeg, lonDeg, rTile, tmp);
        positions.push(tmp.x, tmp.y, tmp.z);
        tmp.normalize();
        normals.push(tmp.x, tmp.y, tmp.z);
        uvs.push(ix / seg, vCoord);
      }
    }
    const stride = seg + 1;
    for (let iy = 0; iy < seg; iy++) {
      for (let ix = 0; ix < seg; ix++) {
        const a = iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    return geom;
  }

  function pumpTileQueue() {
    while (GW.loadingCount < 6 && GW.tileQueue.length > 0) {
      const job = GW.tileQueue.shift();
      const rec = GW.tileCache.get(job.key);
      if (!rec || rec.status !== 'queued') continue;
      rec.status = 'loading';
      GW.loadingCount++;

      const loadUrl = (url, isFallback) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          GW.loadingCount = Math.max(0, GW.loadingCount - 1);
          if (!GW.tileCache.has(job.key)) { pumpTileQueue(); return; }
          const tex = new THREE.Texture(img);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = GW.maxAniso;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;

          const geom = buildSphericalTileGeometry(job.z, job.x, job.y);
          const mat = new THREE.MeshLambertMaterial({
            map: tex,
            polygonOffset: true,
            polygonOffsetFactor: -job.z,
            polygonOffsetUnits: -job.z,
          });
          const mesh = new THREE.Mesh(geom, mat);
          mesh.renderOrder = 10 + job.z;
          GW.tileGroup.add(mesh);
          rec.tex = tex;
          rec.mesh = mesh;
          rec.status = 'ready';
          pumpTileQueue();
          if (typeof window.drawGlobe === 'function') window.drawGlobe();
        };
        img.onerror = () => {
          if (!isFallback && job.fallbackUrl) {
            loadUrl(job.fallbackUrl, true);
            return;
          }
          GW.loadingCount = Math.max(0, GW.loadingCount - 1);
          rec.status = 'error';
          pumpTileQueue();
        };
        img.src = url;
      };
      loadUrl(job.url, false);
    }
  }

  function requestMapTile(layerKey, z, x, y, nowMs) {
    const cfg = MAP_LAYERS[layerKey];
    if (!cfg || !cfg.url) return null;
    const key = `${layerKey}|${z}|${x}|${y}`;
    let rec = GW.tileCache.get(key);
    if (rec) {
      rec.lastUsed = nowMs;
      return rec;
    }
    rec = { key, layer: layerKey, z, x, y, mesh: null, tex: null, status: 'queued', lastUsed: nowMs };
    GW.tileCache.set(key, rec);
    GW.tileQueue.push({
      key, z, x, y,
      url: cfg.url(z, x, y),
      fallbackUrl: cfg.fallback ? cfg.fallback(z, x, y) : null,
    });
    return rec;
  }

  function updateGoogleEarthTiles(rotLat, rotLon, zoom) {
    if (!GW.ready) return;
    const statusEl = document.getElementById('globeTileStatus');
    if (GW.layer === 'nasa') {
      GW.tileGroup.visible = false;
      if (statusEl) statusEl.textContent = 'NASA 离线高清 · 昼夜晨昏';
      return;
    }
    GW.tileGroup.visible = true;

    const targetZ = clampV(Math.round(2.45 + Math.log2(Math.max(1, zoom)) * 1.72), 2, 11);
    GW.currentZ = targetZ;
    const cfg = MAP_LAYERS[GW.layer] || MAP_LAYERS.ghybrid;
    if (statusEl) statusEl.textContent = `${cfg.name} · Z${targetZ}`;

    const qKey = `${GW.layer}|${targetZ}|${rotLat.toFixed(1)}|${rotLon.toFixed(1)}`;
    const nowMs = performance.now();

    if (qKey !== GW.lastTileKey) {
      GW.lastTileKey = qKey;
      // 始终加载 Z=2 全球无缝卫星底图（共 16 张轻量瓦片）作为底层保护，杜绝旋转缩放露白
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          requestMapTile(GW.layer, 2, x, y, nowMs);
        }
      }
      // 加载中间过渡层 + 目标高清层瓦片
      const levels = targetZ > 4 ? [Math.max(3, targetZ - 2), targetZ] : (targetZ > 2 ? [targetZ] : []);
      const camDir = latLonToVec3(rotLat, rotLon, 1).normalize();
      const tileCenter = new THREE.Vector3();

      for (const z of levels) {
        const n = 1 << z;
        const c = latLonToTileXY(rotLat, rotLon, z);
        const span = z === targetZ ? 3 : 2;
        const candidates = [];
        for (let dy = -span; dy <= span; dy++) {
          const ty = c.y + dy;
          if (ty < 0 || ty >= n) continue;
          for (let dx = -span; dx <= span; dx++) {
            const tx = ((c.x + dx) % n + n) % n;
            const cLat = mercatorYToLat(ty + 0.5, n);
            const cLon = ((tx + 0.5) / n) * 360 - 180;
            latLonToVec3(cLat, cLon, 1, tileCenter);
            const dot = camDir.dot(tileCenter);
            if (z <= 3 || dot > 0.25) {
              candidates.push({ tx, ty, dist: dx * dx + dy * dy });
            }
          }
        }
        candidates.sort((a, b) => a.dist - b.dist);
        for (const item of candidates) {
          requestMapTile(GW.layer, z, item.tx, item.ty, nowMs);
        }
      }
      pumpTileQueue();
    }

    // 控制各层级可见性与 LRU 显存回收
    for (const [, rec] of GW.tileCache) {
      if (!rec.mesh) continue;
      rec.mesh.visible = (rec.layer === GW.layer) && (rec.z === 2 || rec.z <= targetZ);
    }
    if (GW.tileCache.size > 240) {
      const arr = Array.from(GW.tileCache.values()).filter(r => r.z > 2 && r.status !== 'loading');
      arr.sort((a, b) => a.lastUsed - b.lastUsed);
      const dropCount = Math.min(40, arr.length);
      for (let i = 0; i < dropCount; i++) {
        const r = arr[i];
        if (r.mesh) {
          GW.tileGroup.remove(r.mesh);
          r.mesh.geometry.dispose();
          r.mesh.material.dispose();
        }
        if (r.tex) r.tex.dispose();
        GW.tileCache.delete(r.key);
      }
    }
  }

  // 重建当前选中过境窗口的 3D 轨道圈、高度光幕、星下点轨迹与站址可视圈
  function syncGlobeOrbitMeshes(GLOBE, visState, helpers) {
    if (!GW.ready) return;
    const { visualAltR, elRGB } = helpers;
    const sel = visState.selected;

    // 1. 完整一周期 3D 轨道环
    if (GLOBE.orbitPts && GLOBE.orbitPts.length >= 2) {
      const pts = GLOBE.orbitPts.map(p => latLonToVec3(p.lat, p.lon, visualAltR(p.alt)));
      GW.orbitLine.geometry.dispose();
      GW.orbitLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      GW.orbitLine.visible = true;
    } else {
      GW.orbitLine.visible = false;
    }

    // 2. 过境弧段 + 3D 高度半透明光幕 + 星下点地面虚线
    if (sel && GLOBE.passPts && GLOBE.passPts.length >= 2) {
      const arcPos = [];
      const arcCol = [];
      const gndPts = [];
      const curPos = [];
      const curCol = [];
      const curIdx = [];
      const vSat = new THREE.Vector3();
      const vGnd = new THREE.Vector3();

      for (let i = 0; i < GLOBE.passPts.length; i++) {
        const pt = GLOBE.passPts[i];
        const rgb = elRGB(pt.el);
        const cr = rgb[0] / 255, cg = rgb[1] / 255, cb = rgb[2] / 255;
        latLonToVec3(pt.lat, pt.lon, visualAltR(pt.alt), vSat);
        latLonToVec3(pt.lat, pt.lon, 1.0045, vGnd);

        arcPos.push(vSat.x, vSat.y, vSat.z);
        arcCol.push(cr, cg, cb);
        gndPts.push(vGnd.clone());

        curPos.push(vSat.x, vSat.y, vSat.z, vGnd.x, vGnd.y, vGnd.z);
        curCol.push(cr, cg, cb, cr * 0.7, cg * 0.8, cb * 0.9);
        if (i > 0) {
          const a = (i - 1) * 2, b = a + 1, c = i * 2, d = c + 1;
          curIdx.push(a, b, c, c, b, d);
        }
      }

      const arcGeom = new THREE.BufferGeometry();
      arcGeom.setAttribute('position', new THREE.Float32BufferAttribute(arcPos, 3));
      arcGeom.setAttribute('color', new THREE.Float32BufferAttribute(arcCol, 3));
      GW.passArcLine.geometry.dispose();
      GW.passArcLine.geometry = arcGeom;
      GW.passArcLine.visible = true;

      GW.groundTrackLine.geometry.dispose();
      GW.groundTrackLine.geometry = new THREE.BufferGeometry().setFromPoints(gndPts);
      GW.groundTrackLine.computeLineDistances();
      GW.groundTrackLine.visible = true;

      const curGeom = new THREE.BufferGeometry();
      curGeom.setAttribute('position', new THREE.Float32BufferAttribute(curPos, 3));
      curGeom.setAttribute('color', new THREE.Float32BufferAttribute(curCol, 3));
      curGeom.setIndex(curIdx);
      GW.curtainMesh.geometry.dispose();
      GW.curtainMesh.geometry = curGeom;
      GW.curtainMesh.visible = true;

      // 3. 地面站可视覆盖足迹圈
      const st = sel.station;
      const altRef = GLOBE.passPts[Math.floor(GLOBE.passPts.length / 2)].alt || 550;
      const minElRad = (sel.pass.minEl || 0) * DEG_R;
      const cosArg = clampV(6371.0 / (6371.0 + Math.max(80, altRef)) * Math.cos(minElRad), -1, 1);
      const alpha = Math.max(0.01, Math.acos(cosArg) - minElRad);
      const lat1 = st.lat * DEG_R, lon1 = st.lon * DEG_R;
      const sinL1 = Math.sin(lat1), cosL1 = Math.cos(lat1);
      const sinA = Math.sin(alpha), cosA = Math.cos(alpha);
      const ringPts = [];
      for (let k = 0; k <= 96; k++) {
        const th = (k / 96) * TAU_R;
        const lat2 = Math.asin(clampV(sinL1 * cosA + cosL1 * sinA * Math.cos(th), -1, 1));
        const lon2 = lon1 + Math.atan2(Math.sin(th) * sinA * cosL1, cosA - sinL1 * Math.sin(lat2));
        ringPts.push(latLonToVec3(lat2 * RAD_D, lon2 * RAD_D, 1.0042));
      }
      GW.footprintLine.geometry.dispose();
      GW.footprintLine.geometry = new THREE.BufferGeometry().setFromPoints(ringPts);
      GW.footprintLine.computeLineDistances();
      GW.footprintLine.visible = true;
    } else {
      GW.passArcLine.visible = false;
      GW.groundTrackLine.visible = false;
      GW.curtainMesh.visible = false;
      GW.footprintLine.visible = false;
    }
  }

  function projectToScreen(vec3, camera, W, H) {
    const p = vec3.clone().project(camera);
    return {
      x: (p.x * 0.5 + 0.5) * W,
      y: (-p.y * 0.5 + 0.5) * H,
      z: p.z,
    };
  }

  function renderGlobeWGL(params) {
    if (!initGlobeWGL()) return false;
    const {
      GLOBE, visState, sel, activeStation, kin, dispSt, dispT, dispBlocked, sun, now, motion,
      visualAltR, satStateAt, setupCanvas, drawDarkPill, displayName, elRGBA,
    } = params;

    const W = GLOBE.w, H = GLOBE.h;
    GW.renderer.setSize(W, H, false);
    GW.camera.aspect = W / Math.max(1, H);
    const offX = Number(GLOBE.viewOffsetX) || 0;
    if (Math.abs(offX) > 1) {
      GW.camera.setViewOffset(W, H, offX, 0, W, H);
    } else {
      GW.camera.clearViewOffset();
    }
    GW.camera.updateProjectionMatrix();

    // 相机位置（支持 0.85× 太空全景平滑放大至 25× 站址城市街道级卫星地图）
    const camDist = 1.0 + 2.32 / Math.pow(Math.max(0.75, GLOBE.zoom), 1.08);
    const camPos = latLonToVec3(GLOBE.rotLat, GLOBE.rotLon, camDist);
    GW.camera.position.copy(camPos);
    GW.camera.lookAt(0, 0, 0);

    // 太阳方向与晨昏夜光控制
    const sunDir = latLonToVec3(sun.lat, sun.lon, 1).normalize();
    const shadeReal = (GW.layer === 'nasa') || GW.terminatorOn;
    if (shadeReal) {
      GW.sunLight.position.copy(sunDir).multiplyScalar(8);
      GW.sunLight.intensity = 2.45;
      GW.ambientLight.intensity = 0.24;
      if (GW.nightMesh) {
        GW.nightMesh.material.uniforms.uSunDir.value.copy(sunDir);
        GW.nightMesh.material.uniforms.uStrength.value = 1.0;
      }
    } else {
      // 谷歌地球标准阅读照明：相机前上方主光，保证夜间过境也能看清卫星城市与中文地名
      const viewSun = camPos.clone().normalize().add(new THREE.Vector3(0.35, 0.45, 0.2)).normalize();
      GW.sunLight.position.copy(viewSun).multiplyScalar(8);
      GW.sunLight.intensity = 1.15;
      GW.ambientLight.intensity = 2.35;
      if (GW.nightMesh) GW.nightMesh.material.uniforms.uStrength.value = 0.0;
    }

    // 云层与经纬网高倍缩放自动淡出（放大看城市地图时云层变薄不挡地名）
    GW.cloudMesh.visible = !!GLOBE.showClouds;
    if (GLOBE.showClouds) {
      GW.cloudMesh.material.opacity = clampV(0.56 / Math.pow(Math.max(1, GLOBE.zoom * 0.7), 0.75), 0.08, 0.56);
      if (motion) GW.cloudMesh.rotation.y = -Math.PI / 2 + (now * 0.000004) % TAU_R;
    }
    GW.gridGroup.visible = GLOBE.zoom < 6.0;

    // 流式更新谷歌地图多级球面瓦片
    updateGoogleEarthTiles(GLOBE.rotLat, GLOBE.rotLon, GLOBE.zoom);

    // 更新站址、卫星、对地传感器锥与射频链路 3D 实体（未执行预报前亦实时显示当前配置站址）
    const stObj = (sel && sel.station) ? sel.station : activeStation;
    const stVec = stObj ? latLonToVec3(stObj.lat, stObj.lon, 1.005) : null;
    if (stVec) {
      GW.stationGroup.position.copy(stVec);
      GW.stationGroup.lookAt(stVec.clone().multiplyScalar(2));
      const markerScale = clampV((camDist - 1.0) * 0.52, 0.08, 1.15);
      GW.stationGroup.scale.setScalar(markerScale);
      const pulse = motion ? (0.75 + 0.45 * Math.sin(now * 0.004)) : 1.0;
      GW.stationGroup.children[1].scale.setScalar(pulse);
      GW.stationGroup.visible = true;
    } else {
      GW.stationGroup.visible = false;
    }

    let satVec = null, sspVec = null;
    if (sel && dispSt) {
      const rSat = visualAltR(dispSt.alt);
      satVec = latLonToVec3(dispSt.lat, dispSt.lon, rSat);
      sspVec = latLonToVec3(dispSt.lat, dispSt.lon, 1.004);

      GW.satGroup.position.copy(satVec);
      const satScale = clampV((camDist - 1.0) * 0.68, 0.16, 1.25);
      GW.satGroup.scale.setScalar(satScale);
      const nextSt = satStateAt(dispT + 8000);
      if (nextSt) {
        const nextVec = latLonToVec3(nextSt.lat, nextSt.lon, visualAltR(nextSt.alt));
        GW.satGroup.up.copy(satVec).normalize();
        GW.satGroup.lookAt(nextVec);
      }
      GW.satGroup.visible = true;

      // 对地紫青色传感器视场锥
      const hCone = satVec.distanceTo(sspVec);
      if (hCone > 0.004) {
        const mid = satVec.clone().add(sspVec).multiplyScalar(0.5);
        GW.nadirCone.position.copy(mid);
        GW.nadirCone.scale.set(Math.min(0.085, hCone * 0.42), hCone, Math.min(0.085, hCone * 0.42));
        GW.nadirCone.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          satVec.clone().sub(sspVec).normalize()
        );
        GW.nadirCone.visible = true;

        GW.nadirLine.geometry.dispose();
        GW.nadirLine.geometry = new THREE.BufferGeometry().setFromPoints([sspVec, satVec]);
        GW.nadirLine.computeLineDistances();
        GW.nadirLine.visible = true;
      } else {
        GW.nadirCone.visible = false;
        GW.nadirLine.visible = false;
      }

      // 站星 3D 射频波束与相干脉冲球
      if (stVec) {
        GW.rfLinkLine.geometry.dispose();
        GW.rfLinkLine.geometry = new THREE.BufferGeometry().setFromPoints([stVec, satVec]);
        GW.rfLinkLine.material.color.setHex(dispBlocked ? 0xf87171 : 0x34d399);
        GW.rfLinkLine.visible = true;

        for (let i = 0; i < GW.rfPulses.length; i++) {
          const pMesh = GW.rfPulses[i];
          if (motion && !dispBlocked) {
            const f = ((now / 1250) + i / GW.rfPulses.length) % 1;
            pMesh.position.lerpVectors(stVec, satVec, f);
            pMesh.scale.setScalar(satScale);
            pMesh.visible = true;
          } else {
            pMesh.visible = false;
          }
        }
      }
    } else {
      GW.satGroup.visible = false;
      GW.nadirCone.visible = false;
      GW.nadirLine.visible = false;
      GW.rfLinkLine.visible = false;
      GW.rfPulses.forEach(p => { p.visible = false; });
    }

    GW.renderer.render(GW.scene, GW.camera);

    // 2D 高清 HUD 文字铭牌投影叠层
    const ov = document.getElementById('globeOverlayCanvas');
    if (ov) {
      const ctx = setupCanvas(ov, W, H);
      ctx.clearRect(0, 0, W, H);
      const camNorm = camPos.clone().normalize();

      if (stObj && stVec && stVec.clone().normalize().dot(camNorm) > 0.05) {
        const sp = projectToScreen(stVec, GW.camera, W, H);
        if (sp.z < 1) {
          drawDarkPill(ctx, '📡 ' + stObj.name, sp.x + 10, sp.y - 12, '#7dd3fc', W, H);
        }
      }
      if (sel && satVec && dispSt) {
        // 判断卫星是否被地球球体遮挡
        const toCam = camPos.clone().sub(satVec);
        const tClosest = clampV(-satVec.dot(toCam) / toCam.lengthSq(), 0, 1);
        const closestPt = satVec.clone().addScaledVector(toCam, tClosest);
        const occluded = tClosest > 0.01 && closestPt.length() < 0.992;
        if (!occluded) {
          const sp = projectToScreen(satVec, GW.camera, W, H);
          if (sp.z < 1) {
            const tag = `${displayName(sel.sat)} · ${dispSt.speed.toFixed(2)} km/s`;
            ctx.font = '600 10.5px ui-monospace, Menlo, Consolas, monospace';
            const tagW = ctx.measureText(tag).width + 18;
            let px = sp.x + 14, py = sp.y - 16;
            if (py < 48 && px + tagW > W - 210) {
              px = Math.max(8, sp.x - tagW - 14);
              py = Math.max(16, sp.y - 10);
            }
            drawDarkPill(ctx, tag, px, py, dispBlocked ? '#fca5a5' : elRGBA(dispSt.el, 1), W, H);

            if (sspVec) {
              const gp = projectToScreen(sspVec, GW.camera, W, H);
              if (Math.hypot(gp.x - sp.x, gp.y - sp.y) > 34) {
                drawDarkPill(ctx, `H ${Math.round(dispSt.alt)} km`, (sp.x + gp.x) * 0.5 + 8, (sp.y + gp.y) * 0.5, '#e9d5ff', W, H);
              }
            }
          }
        }
      }
    }
    return true;
  }

  // =========================================================================
  // PART 2: 参考图级高精度三维空间桁架卡塞格伦抛物面地面站天线 (Three.js WebGL)
  // 1:1 还原：四角混凝土独立基础墩 + 空间钢管金字塔斜撑底座 + 法兰中心塔筒 +
  // 转台箱体与双层检修走道爬梯栏杆 + 背部半圆大齿圈配重扇轮 + 多面体中心馈源背舱 +
  // 500+ 根三维辐射空间钢管背架桁架 + 分块哑光白抛物面与顶点卡塞格伦馈源喇叭塔 +
  // 四脚箱式撑杆（带爬梯横档与张紧拉索）+ 顶部副反射面圆筒护罩、环形检修笼与红色障碍灯
  // =========================================================================
  const DW = {
    ready: false,
    failed: false,
    renderer: null,
    scene: null,
    camera: null,
    azGroup: null,
    xLowerGroup: null,
    elTiltGroup: null,
    dishScaleGroup: null,
    beamGroup: null,
    beamConeMesh: null,
    beamCoreLine: null,
    beamRings: [],
    maskWallGroup: null,
    maskKey: '',
    feedLocalY: 1.55,
  };

  // 构建检修栏杆（沿路径点生成立柱 + 上下双横杆）
  function buildHandrailSegments(pathPts, height, postStep) {
    const segs = [];
    const rRail = 0.0085, rPost = 0.0095;
    for (let i = 0; i < pathPts.length - 1; i++) {
      const a = pathPts[i], b = pathPts[i + 1];
      // 顶栏与中栏
      segs.push([a[0], a[1] + height, a[2], b[0], b[1] + height, b[2], rRail]);
      segs.push([a[0], a[1] + height * 0.52, a[2], b[0], b[1] + height * 0.52, b[2], rRail * 0.85]);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const nP = Math.max(1, Math.round(len / (postStep || 0.22)));
      for (let k = 0; k <= nP; k++) {
        if (i > 0 && k === 0) continue;
        const t = k / nP;
        const px = a[0] + (b[0] - a[0]) * t;
        const py = a[1] + (b[1] - a[1]) * t;
        const pz = a[2] + (b[2] - a[2]) * t;
        segs.push([px, py, pz, px, py + height, pz, rPost]);
      }
    }
    return segs;
  }

  // 构建带踏步与两侧扶手的斜爬梯
  function buildStairwayGroup(pStart, pEnd, width, matSteel, matRail) {
    const g = new THREE.Group();
    const dx = pEnd[0] - pStart[0], dy = pEnd[1] - pStart[1], dz = pEnd[2] - pStart[2];
    const horiz = Math.hypot(dx, dz) || 0.001;
    const yaw = Math.atan2(dx, dz);
    const nx = Math.cos(yaw) * (width * 0.5);
    const nz = -Math.sin(yaw) * (width * 0.5);

    const segs = [];
    // 左右斜梁与扶手
    for (const s of [-1, 1]) {
      const ox = s * nx, oz = s * nz;
      segs.push([pStart[0] + ox, pStart[1], pStart[2] + oz, pEnd[0] + ox, pEnd[1], pEnd[2] + oz, 0.015]);
      segs.push([pStart[0] + ox, pStart[1] + 0.22, pStart[2] + oz, pEnd[0] + ox, pEnd[1] + 0.22, pEnd[2] + oz, 0.009]);
      segs.push([pStart[0] + ox, pStart[1] + 0.11, pStart[2] + oz, pEnd[0] + ox, pEnd[1] + 0.11, pEnd[2] + oz, 0.007]);
      for (let k = 0; k <= 4; k++) {
        const t = k / 4;
        const px = pStart[0] + dx * t + ox, py = pStart[1] + dy * t, pz = pStart[2] + dz * t + oz;
        segs.push([px, py, pz, px, py + 0.22, pz, 0.0085]);
      }
    }
    const railMesh = new THREE.Mesh(buildMergedTubeTruss(segs, 5), matRail);
    railMesh.castShadow = true;
    g.add(railMesh);

    // 踏步板
    const nSteps = Math.max(5, Math.round(Math.abs(dy) / 0.065));
    const stepGeom = new THREE.BoxGeometry(width, 0.012, Math.max(0.045, horiz / nSteps * 0.9));
    for (let i = 1; i < nSteps; i++) {
      const t = i / nSteps;
      const st = new THREE.Mesh(stepGeom, matSteel);
      st.position.set(pStart[0] + dx * t, pStart[1] + dy * t, pStart[2] + dz * t);
      st.rotation.y = yaw;
      g.add(st);
    }
    return g;
  }

  // 构建参考图核心：抛物面主反射面 + 三维辐射空间钢管桁架背架 + 半圆大齿圈配重扇轮 + 馈源舱 + 四脚撑杆 + 副面圆筒护罩与红灯
  function buildReferenceDishHead(mats) {
    const head = new THREE.Group(); // 局部瞄准轴 = +Y，旋转俯仰枢轴在 (0, 0, 0)

    const R = 1.36;                 // 基准抛物面半径（后续按口径 D 动态缩放）
    const F = 0.96;                 // 焦距 (f/D ≈ 0.353，与参考图深碗卡塞格伦比例一致)
    const yVertex = 0.30;           // 抛物面顶点相对俯仰轴偏移
    const zParab = r => yVertex + (r * r) / (4 * F);

    // ── A. 背部标志性双片半圆形大齿圈配重扇轮 (Semicircular Ribbed Bull-Gear Sectors) ──
    const gearRadius = 0.44;
    const gearShape = new THREE.Shape();
    gearShape.absarc(0, 0, gearRadius, Math.PI, TAU_R, false);
    gearShape.lineTo(gearRadius * 0.85, 0.14);
    gearShape.lineTo(-gearRadius * 0.85, 0.14);
    gearShape.closePath();

    const gearGeom = new THREE.ExtrudeGeometry(gearShape, {
      depth: 0.065, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 36,
    });
    gearGeom.translate(0, 0, -0.0325);

    for (const sideX of [-0.21, 0.21]) {
      const wheelGrp = new THREE.Group();
      wheelGrp.position.x = sideX;
      wheelGrp.rotation.y = Math.PI / 2; // 使半圆扇轮位于 Y-Z 俯仰平面内！

      const sector = new THREE.Mesh(gearGeom, mats.white);
      sector.castShadow = true;
      sector.receiveShadow = true;
      wheelGrp.add(sector);

      // 半圆外缘深色精密齿条弧带
      const rackGeom = new THREE.CylinderGeometry(gearRadius + 0.011, gearRadius + 0.011, 0.045, 40, 1, true, Math.PI * 0.52, Math.PI * 0.96);
      const rack = new THREE.Mesh(rackGeom, mats.darkMetal);
      rack.rotation.x = Math.PI / 2;
      wheelGrp.add(rack);

      // 扇轮表面加强筋条与减重孔螺栓细节
      for (let k = 0; k < 9; k++) {
        const ang = Math.PI + (k + 0.5) / 9 * Math.PI;
        const rib = new THREE.Mesh(new THREE.BoxGeometry(gearRadius * 0.56, 0.016, 0.078), mats.lightSteel);
        rib.position.set(Math.cos(ang) * gearRadius * 0.54, Math.sin(ang) * gearRadius * 0.54, 0);
        rib.rotation.z = ang;
        wheelGrp.add(rib);
      }
      head.add(wheelGrp);
    }

    // 连接两片半圆配重扇轮的底部弧形配重横梁箱与中心耳轴套筒
    const trunnionShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.68, 24), mats.lightSteel);
    trunnionShaft.rotation.z = Math.PI / 2;
    head.add(trunnionShaft);

    const ballastBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.42), mats.white);
    ballastBox.position.set(0, -0.32, 0);
    ballastBox.castShadow = true;
    head.add(ballastBox);

    // ── B. 抛物面背部中心多面体馈源接收机背舱 (Faceted Octagonal Receiver Hub Cabin) ──
    const hubCabin = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.24, 8), mats.white);
    hubCabin.position.set(0, 0.17, 0);
    hubCabin.castShadow = true;
    hubCabin.receiveShadow = true;
    head.add(hubCabin);

    // 背舱外围一圈立体梯形设备舱包块（严格对应参考图左图背部 8 块凸起加强舱盒）
    for (let k = 0; k < 8; k++) {
      const a = (k + 0.5) / 8 * TAU_R;
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.17, 0.14), mats.offWhite);
      pod.position.set(Math.cos(a) * 0.39, 0.18, Math.sin(a) * 0.39);
      pod.rotation.y = -a;
      pod.castShadow = true;
      head.add(pod);
    }

    // ── C. 500+ 根三维辐射状空间钢管背架桁架 (3D Radial & Hoop Space-Frame Back-Structure) ──
    const trussSegs = [];
    const nRad = 24;
    const rRings = [0.35, 0.58, 0.84, 1.10, R];
    const yUpper = r => zParab(r) - 0.014;
    // 下弦深度曲线：中心深，向边缘收拢并在最外圈保留参考图标志性的立体边缘桁架框厚度 (0.145)
    const yLower = r => {
      const t = (r - 0.35) / (R - 0.35);
      return zParab(r) - (0.24 * (1 - t * 0.42));
    };

    // 1) 24 榀径向主桁架肋（上弦杆 + 下弦杆 + 竖腹杆 + 斜腹杆 Warren V-Truss）
    for (let ir = 0; ir < nRad; ir++) {
      const a = (ir / nRad) * TAU_R;
      const ca = Math.cos(a), sa = Math.sin(a);
      for (let j = 0; j < rRings.length - 1; j++) {
        const r0 = rRings[j], r1 = rRings[j + 1];
        const rm = (r0 + r1) * 0.5;
        const u0 = [r0 * ca, yUpper(r0), r0 * sa];
        const u1 = [r1 * ca, yUpper(r1), r1 * sa];
        const um = [rm * ca, yUpper(rm), rm * sa];
        const l0 = [r0 * ca, yLower(r0), r0 * sa];
        const l1 = [r1 * ca, yLower(r1), r1 * sa];

        // 径向上弦与下弦钢管
        trussSegs.push([u0[0], u0[1], u0[2], um[0], um[1], um[2], 0.011]);
        trussSegs.push([um[0], um[1], um[2], u1[0], u1[1], u1[2], 0.011]);
        trussSegs.push([l0[0], l0[1], l0[2], l1[0], l1[1], l1[2], 0.0125]);
        // 节点竖杆与双斜腹杆
        trussSegs.push([u1[0], u1[1], u1[2], l1[0], l1[1], l1[2], 0.0095]);
        trussSegs.push([l0[0], l0[1], l0[2], um[0], um[1], um[2], 0.0085]);
        trussSegs.push([um[0], um[1], um[2], l1[0], l1[1], l1[2], 0.0085]);
      }
    }

    // 2) 5 道同心环向双层箍环 + 外圈标志性镂空空间边桁架斜撑 (Exposed Rim Space-Truss Cage)
    for (let j = 0; j < rRings.length; j++) {
      const rr = rRings[j];
      const yu = yUpper(rr), yl = yLower(rr);
      const isRim = j === rRings.length - 1;
      for (let ir = 0; ir < nRad; ir++) {
        const a0 = (ir / nRad) * TAU_R;
        const a1 = ((ir + 1) / nRad) * TAU_R;
        const am = (a0 + a1) * 0.5;
        const x0 = rr * Math.cos(a0), z0 = rr * Math.sin(a0);
        const x1 = rr * Math.cos(a1), z1 = rr * Math.sin(a1);
        const xm = rr * Math.cos(am), zm = rr * Math.sin(am);

        trussSegs.push([x0, yu, z0, x1, yu, z1, isRim ? 0.014 : 0.0095]);
        trussSegs.push([x0, yl, z0, x1, yl, z1, isRim ? 0.013 : 0.0105]);

        if (isRim || j === 2 || j === 3) {
          // 环向空间 V 型斜撑（外沿立体网格圈在正侧面视角清晰可见，完美复刻参考图右图边缘）
          trussSegs.push([x0, yl, z0, xm, yu, zm, isRim ? 0.0095 : 0.0075]);
          trussSegs.push([xm, yu, zm, x1, yl, z1, isRim ? 0.0095 : 0.0075]);
        }
      }
    }

    const trussMesh = new THREE.Mesh(buildMergedTubeTruss(trussSegs, 6), mats.trussWhite);
    trussMesh.castShadow = true;
    trussMesh.receiveShadow = true;
    head.add(trussMesh);

    // ── D. 哑光白精密铝板分块抛物面主反射面 (Segmented Matte-White Parabolic Reflector) ──
    const profPts = [];
    const nLathe = 28;
    for (let i = 0; i <= nLathe; i++) {
      const rr = (i / nLathe) * R;
      profPts.push(new THREE.Vector2(rr, zParab(rr)));
    }
    const dishFrontGeom = new THREE.LatheGeometry(profPts, 64);
    const dishFront = new THREE.Mesh(dishFrontGeom, mats.dishBowl);
    dishFront.castShadow = true;
    dishFront.receiveShadow = true;
    head.add(dishFront);

    // 反射面背面薄铝板衬底（防止光线从正面穿透，同时让背面空间桁架完全外露！）
    const backPts = [];
    for (let i = 0; i <= nLathe; i++) {
      const rr = (i / nLathe) * (R - 0.012);
      backPts.push(new THREE.Vector2(rr, zParab(rr) - 0.011));
    }
    const dishBackGeom = new THREE.LatheGeometry(backPts.reverse(), 64);
    const dishBack = new THREE.Mesh(dishBackGeom, mats.panelBack);
    dishBack.receiveShadow = true;
    head.add(dishBack);

    // 抛物面外沿精密包边圆环管 (Rolled White Perimeter Lip)
    const rimTorus = new THREE.Mesh(new THREE.TorusGeometry(R, 0.019, 14, 72), mats.white);
    rimTorus.rotation.x = Math.PI / 2;
    rimTorus.position.y = zParab(R);
    rimTorus.castShadow = true;
    head.add(rimTorus);

    // 抛物面凹面精细分块拼缝线（同心环缝 + 辐射拼缝，呈现真实大口径铝板拼装质感）
    const seamPts = [];
    for (const frac of [0.24, 0.48, 0.72, 0.90]) {
      const rr = R * frac, yy = zParab(rr) + 0.0025;
      for (let k = 0; k < 64; k++) {
        const a0 = (k / 64) * TAU_R, a1 = ((k + 1) / 64) * TAU_R;
        seamPts.push(new THREE.Vector3(rr * Math.cos(a0), yy, rr * Math.sin(a0)));
        seamPts.push(new THREE.Vector3(rr * Math.cos(a1), yy, rr * Math.sin(a1)));
      }
    }
    for (let ir = 0; ir < 24; ir++) {
      const a = (ir / 24) * TAU_R, ca = Math.cos(a), sa = Math.sin(a);
      for (let s = 3; s < 20; s++) {
        const r0 = (s / 20) * R, r1 = ((s + 1) / 20) * R;
        seamPts.push(new THREE.Vector3(r0 * ca, zParab(r0) + 0.0022, r0 * sa));
        seamPts.push(new THREE.Vector3(r1 * ca, zParab(r1) + 0.0022, r1 * sa));
      }
    }
    const seamLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(seamPts),
      new THREE.LineBasicMaterial({ color: 0x8b99ab, transparent: true, opacity: 0.28 })
    );
    head.add(seamLines);

    // ── E. 抛物面中心顶点卡塞格伦多喇叭馈源塔组件 (Central Vertex Cassegrain Feed Turret) ──
    const feedBase = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.16, 0.055, 24), mats.lightSteel);
    feedBase.position.y = yVertex + 0.028;
    head.add(feedBase);

    const feedTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.105, 0.13, 20), mats.white);
    feedTurret.position.y = yVertex + 0.11;
    feedTurret.castShadow = true;
    head.add(feedTurret);

    // 波纹馈源喇叭口 + 深色波导内腔 + 副馈源小筒（精确复刻参考图右图碗心细节）
    const mainHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.042, 0.085, 20), mats.lightSteel);
    mainHorn.position.y = yVertex + 0.20;
    head.add(mainHorn);

    const hornDark = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.032, 0.02, 20), mats.darkMetal);
    hornDark.position.y = yVertex + 0.236;
    head.add(hornDark);

    for (const side of [-1, 1]) {
      const auxBox = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.085, 0.052), mats.offWhite);
      auxBox.position.set(side * 0.095, yVertex + 0.085, 0.02);
      head.add(auxBox);
    }

    // 馈源口顶部环形校准支架圈
    const feedGuardSegs = [];
    const fgY = yVertex + 0.245, fgR = 0.056;
    for (let k = 0; k < 12; k++) {
      const a0 = (k / 12) * TAU_R, a1 = ((k + 1) / 12) * TAU_R;
      feedGuardSegs.push([fgR * Math.cos(a0), fgY, fgR * Math.sin(a0), fgR * Math.cos(a1), fgY, fgR * Math.sin(a1), 0.0045]);
    }
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU_R;
      feedGuardSegs.push([0.08 * Math.cos(a), yVertex + 0.15, 0.08 * Math.sin(a), fgR * Math.cos(a), fgY, fgR * Math.sin(a), 0.0045]);
    }
    head.add(new THREE.Mesh(buildMergedTubeTruss(feedGuardSegs, 5), mats.darkMetal));

    // ── F. 四脚流线型箱式馈源撑杆 + 爬梯横档 + 交叉拉索 (4 Box Quadripod Struts, Rungs & Guy Wires) ──
    const yFocus = yVertex + F + 0.16;
    DW.feedLocalY = yFocus + 0.08;
    const rFoot = R * 0.61;
    const yFoot = zParab(rFoot);
    const rTop = 0.165;
    const legRungSegs = [];
    const cablePts = [];
    const legTopPts = [];
    const legMidPts = [];

    for (let k = 0; k < 4; k++) {
      const ang = (k * 0.5 + 0.25) * Math.PI;
      const p0 = new THREE.Vector3(rFoot * Math.cos(ang), yFoot - 0.01, rFoot * Math.sin(ang));
      const p1 = new THREE.Vector3(rTop * Math.cos(ang), yFocus + 0.02, rTop * Math.sin(ang));
      legTopPts.push(p1);
      legMidPts.push(p0.clone().lerp(p1, 0.52));

      const dir = p1.clone().sub(p0);
      const len = dir.length();
      // 流线矩形截面箱式撑杆（带顶部与底部加强节点靴）
      const legGeom = new THREE.BoxGeometry(0.052, len, 0.072);
      const leg = new THREE.Mesh(legGeom, mats.white);
      leg.position.copy(p0).addScaledVector(dir, 0.5);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      leg.rotation.y = -ang;
      leg.castShadow = true;
      leg.receiveShadow = true;
      head.add(leg);

      // 参考图中两根撑杆外侧带有精细检修爬梯横档！
      if (k === 0 || k === 2) {
        const outN = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
        const sideT = new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang));
        const nRungs = 16;
        for (let ir = 1; ir < nRungs; ir++) {
          const c = p0.clone().lerp(p1, ir / nRungs).addScaledVector(outN, 0.044);
          const rL = c.clone().addScaledVector(sideT, -0.036);
          const rR = c.clone().addScaledVector(sideT, 0.036);
          legRungSegs.push([rL.x, rL.y, rL.z, rR.x, rR.y, rR.z, 0.0042]);
        }
        const bL = p0.clone().addScaledVector(outN, 0.044).addScaledVector(sideT, -0.036);
        const tL = p1.clone().addScaledVector(outN, 0.044).addScaledVector(sideT, -0.036);
        const bR = p0.clone().addScaledVector(outN, 0.044).addScaledVector(sideT, 0.036);
        const tR = p1.clone().addScaledVector(outN, 0.044).addScaledVector(sideT, 0.036);
        legRungSegs.push([bL.x, bL.y, bL.z, tL.x, tL.y, tL.z, 0.005]);
        legRungSegs.push([bR.x, bR.y, bR.z, tR.x, tR.y, tR.z, 0.005]);
      }
    }
    head.add(new THREE.Mesh(buildMergedTubeTruss(legRungSegs, 5), mats.lightSteel));

    // 四脚撑杆之间的黑色张紧防振钢索（完美还原参考图撑杆间细斜拉线！）
    for (let k = 0; k < 4; k++) {
      const kNext = (k + 1) % 4;
      cablePts.push(legMidPts[k], legTopPts[kNext]);
      cablePts.push(legMidPts[kNext], legTopPts[k]);
    }
    const guyLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(cablePts),
      new THREE.LineBasicMaterial({ color: 0x1e242d, transparent: true, opacity: 0.72 })
    );
    head.add(guyLines);

    // ── G. 顶部圆柱形卡塞格伦副反射面护罩筒 + 环形检修护栏笼 + 红色航空障碍灯 ──
    const shroud = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.178, 0.25, 28, 1, true), mats.white);
    shroud.position.y = yFocus + 0.02;
    shroud.castShadow = true;
    head.add(shroud);

    const shroudCap = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.025, 28), mats.offWhite);
    shroudCap.position.y = yFocus + 0.135;
    head.add(shroudCap);

    // 护罩筒内凹双曲面金属副反射面 (Hyperboloid Sub-reflector)
    const subRefl = new THREE.Mesh(new THREE.SphereGeometry(0.148, 24, 12, 0, TAU_R, 0, Math.PI * 0.45), mats.lightSteel);
    subRefl.rotation.x = Math.PI;
    subRefl.position.y = yFocus + 0.01;
    head.add(subRefl);

    // 护罩筒外侧竖向加强筋与撑杆耳板
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU_R;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.25, 0.022), mats.offWhite);
      rib.position.set(Math.cos(a) * 0.174, yFocus + 0.02, Math.sin(a) * 0.174);
      rib.rotation.y = -a;
      head.add(rib);
    }

    // 顶部副面圆筒上方的环形检修钢护栏笼 (Top Circular Safety Cage)
    const cageSegs = [];
    const cageR = 0.195, cageBaseY = yFocus + 0.14, cageH = 0.165;
    for (let k = 0; k < 24; k++) {
      const a0 = (k / 24) * TAU_R, a1 = ((k + 1) / 24) * TAU_R;
      const x0 = cageR * Math.cos(a0), z0 = cageR * Math.sin(a0);
      const x1 = cageR * Math.cos(a1), z1 = cageR * Math.sin(a1);
      cageSegs.push([x0, cageBaseY + cageH, z0, x1, cageBaseY + cageH, z1, 0.0055]);
      cageSegs.push([x0, cageBaseY + cageH * 0.52, z0, x1, cageBaseY + cageH * 0.52, z1, 0.0045]);
      if (k % 3 === 0) {
        cageSegs.push([x0 * 0.85, cageBaseY, z0 * 0.85, x0, cageBaseY, z0, 0.0055]);
        cageSegs.push([x0, cageBaseY, z0, x0, cageBaseY + cageH, z0, 0.0055]);
      }
    }
    // 顶部中心驱动电机小筒 + 避雷针与红色航空障碍警示灯
    const actCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.11, 20), mats.darkMetal);
    actCyl.position.y = cageBaseY + 0.055;
    head.add(actCyl);

    cageSegs.push([0.05, cageBaseY + 0.08, 0, 0.05, cageBaseY + cageH + 0.09, 0, 0.005]);
    cageSegs.push([-0.05, cageBaseY + 0.08, 0, -0.05, cageBaseY + cageH + 0.12, 0, 0.0035]);
    head.add(new THREE.Mesh(buildMergedTubeTruss(cageSegs, 5), mats.lightSteel));

    const redBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.021, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0xff2424, emissive: 0xff1111, emissiveIntensity: 2.2, roughness: 0.2,
      })
    );
    redBeacon.position.set(0.05, cageBaseY + cageH + 0.10, 0);
    head.add(redBeacon);

    return head;
  }

  function initDishWGL() {
    if (DW.ready || DW.failed) return DW.ready;
    const cv = document.getElementById('dishCanvas');
    if (!cv) return false;
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: cv,
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      DW.renderer = renderer;
    } catch (e) {
      DW.failed = true;
      return false;
    }

    const scene = new THREE.Scene();
    // 参考图同款深炭灰工业摄影棚/暗夜测控场渐变质感背景
    scene.background = new THREE.Color(0x141a24);
    scene.fog = new THREE.FogExp2(0x141a24, 0.042);
    DW.scene = scene;

    const camera = new THREE.PerspectiveCamera(36, 1.2, 0.1, 60);
    DW.camera = camera;

    // ── 影棚级三点 PBR 布光（暖白主光雕塑抛物面明暗交界线 + 冷蓝天空补光 + 背轮廓光） ──
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x283242, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.55);
    keyLight.position.set(4.8, 6.4, 4.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1.0;
    keyLight.shadow.camera.far = 18;
    const dCam = 3.8;
    keyLight.shadow.camera.left = -dCam;
    keyLight.shadow.camera.right = dCam;
    keyLight.shadow.camera.top = dCam;
    keyLight.shadow.camera.bottom = -dCam;
    keyLight.shadow.bias = -0.0008;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.85);
    fillLight.position.set(-4.5, 3.0, -3.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.95);
    rimLight.position.set(-1.5, 5.2, -5.5);
    scene.add(rimLight);

    // ── PBR 材质库 ──
    const mats = {
      white: new THREE.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.46, metalness: 0.14 }),
      offWhite: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.52, metalness: 0.16 }),
      trussWhite: new THREE.MeshStandardMaterial({ color: 0xe7edf5, roughness: 0.42, metalness: 0.22 }),
      dishBowl: new THREE.MeshStandardMaterial({
        color: 0xf4f7fb, roughness: 0.44, metalness: 0.12, side: THREE.DoubleSide,
      }),
      panelBack: new THREE.MeshStandardMaterial({
        color: 0xcbd5e1, roughness: 0.58, metalness: 0.18, side: THREE.DoubleSide,
      }),
      lightSteel: new THREE.MeshStandardMaterial({ color: 0xc4cedb, roughness: 0.36, metalness: 0.46 }),
      darkMetal: new THREE.MeshStandardMaterial({ color: 0x262e3a, roughness: 0.38, metalness: 0.68 }),
      concrete: new THREE.MeshStandardMaterial({ color: 0x626b78, roughness: 0.88, metalness: 0.05 }),
    };

    // ── 1. 地面测控台地坪与方位罗盘环 (y = 0) ──
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(4.6, 72),
      new THREE.MeshStandardMaterial({ color: 0x1b2330, roughness: 0.56, metalness: 0.22 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const compassGroup = new THREE.Group();
    const ringMat1 = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42 });
    const ringMat2 = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.18 });
    for (const rr of [1.45, 2.35]) {
      const pts = [];
      for (let k = 0; k <= 96; k++) {
        const a = (k / 96) * TAU_R;
        pts.push(new THREE.Vector3(rr * Math.sin(a), 0.006, -rr * Math.cos(a)));
      }
      compassGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), rr > 2 ? ringMat1 : ringMat2));
    }
    const tickPts = [];
    for (let az = 0; az < 360; az += 15) {
      const a = az * DEG_R;
      const rIn = az % 90 === 0 ? 1.15 : (az % 30 === 0 ? 2.08 : 2.24);
      tickPts.push(
        new THREE.Vector3(rIn * Math.sin(a), 0.006, -rIn * Math.cos(a)),
        new THREE.Vector3(2.35 * Math.sin(a), 0.006, -2.35 * Math.cos(a))
      );
    }
    compassGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts), ringMat2));
    scene.add(compassGroup);

    // 地面遮蔽围墙组（动态按站址遮蔽角更新）
    DW.maskWallGroup = new THREE.Group();
    scene.add(DW.maskWallGroup);

    // ── 2. 固定底座：四角混凝土独立基础墩 + 空间钢管金字塔斜撑底座 + 法兰中心塔筒 ──
    const baseGroup = new THREE.Group();
    const footOffset = 0.78;
    const baseTubeSegs = [];
    const cornerTops = [];

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const fx = sx * footOffset, fz = sz * footOffset;
        // 梯形混凝土基础独立墩 (Battered Concrete Plinth)
        const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.22, 4), mats.concrete);
        plinth.rotation.y = Math.PI / 4;
        plinth.position.set(fx, 0.11, fz);
        plinth.castShadow = true;
        plinth.receiveShadow = true;
        baseGroup.add(plinth);

        const capPlate = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.035, 0.20), mats.lightSteel);
        capPlate.position.set(fx, 0.23, fz);
        baseGroup.add(capPlate);

        const joint = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 14), mats.white);
        joint.position.set(fx * 0.94, 0.26, fz * 0.94);
        baseGroup.add(joint);
        cornerTops.push([fx * 0.94, 0.26, fz * 0.94]);
      }
    }

    // 四周水平粗钢管围梁 + 对角辐射底管 + 8 根金字塔斜撑粗钢管（完美对应参考图底座！）
    const cOrder = [cornerTops[0], cornerTops[1], cornerTops[3], cornerTops[2]];
    for (let i = 0; i < 4; i++) {
      const a = cOrder[i], b = cOrder[(i + 1) % 4];
      baseTubeSegs.push([a[0], a[1], a[2], b[0], b[1], b[2], 0.044]);
      baseTubeSegs.push([a[0], a[1], a[2], 0, 0.26, 0, 0.038]);
      // 每角双斜撑杆汇聚至中心塔筒上法兰圈 (y = 0.74)
      const ang = Math.atan2(a[2], a[0]);
      for (const off of [-0.26, 0.26]) {
        const tx = 0.34 * Math.cos(ang + off), tz = 0.34 * Math.sin(ang + off);
        baseTubeSegs.push([a[0], a[1], a[2], tx, 0.73, tz, 0.042]);
      }
    }
    const baseTrussMesh = new THREE.Mesh(buildMergedTubeTruss(baseTubeSegs, 10), mats.white);
    baseTrussMesh.castShadow = true;
    baseTrussMesh.receiveShadow = true;
    baseGroup.add(baseTrussMesh);

    // 中心圆柱钢塔筒 + 上中下三道法兰加强环 + 竖向筋板
    const towerCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.66, 28), mats.white);
    towerCyl.position.y = 0.47;
    towerCyl.castShadow = true;
    towerCyl.receiveShadow = true;
    baseGroup.add(towerCyl);

    for (const fy of [0.18, 0.48, 0.76]) {
      const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.385, 0.385, 0.035, 32), mats.lightSteel);
      fl.position.y = fy;
      fl.castShadow = true;
      baseGroup.add(fl);
    }
    const slewRing = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.06, 32), mats.darkMetal);
    slewRing.position.y = 0.80;
    baseGroup.add(slewRing);

    // 底座右侧第一段斜爬梯（从地面踏上塔筒中层检修环台）
    baseGroup.add(buildStairwayGroup([0.78, 0.02, 0.62], [0.42, 0.78, 0.16], 0.18, mats.lightSteel, mats.lightSteel));
    scene.add(baseGroup);

    // ── 3. 转台立柱箱体 + 双侧检修走道平台、栏杆与二段爬梯 (Turret Alidade & Catwalks) ──
    const azGroup = new THREE.Group();
    azGroup.position.set(0, 0.83, 0); // 位于回转支承顶面
    scene.add(azGroup);
    DW.azGroup = azGroup;

    // 转台主箱体（参考图折面白色金属立柱 + 左右双叉耳轴支座）
    const turretBase = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.42, 0.56), mats.white);
    turretBase.position.set(0, 0.21, 0);
    turretBase.castShadow = true;
    turretBase.receiveShadow = true;
    azGroup.add(turretBase);

    for (const sx of [-0.27, 0.27]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.52, 0.44), mats.white);
      cheek.position.set(sx, 0.58, 0);
      cheek.castShadow = true;
      cheek.receiveShadow = true;
      azGroup.add(cheek);

      const bearingCap = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.13, 24), mats.lightSteel);
      bearingCap.rotation.z = Math.PI / 2;
      bearingCap.position.set(sx, 0.78, 0);
      azGroup.add(bearingCap);
    }

    // 环绕转台的三面悬挑钢格栅走道平台 + 精细双横杆安全护栏 + 上层斜爬梯（精准还原参考图走道栏杆！）
    const deckY = 0.44;
    const deckL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.024, 0.96), mats.lightSteel);
    deckL.position.set(-0.44, deckY, 0.06);
    const deckR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.024, 0.96), mats.lightSteel);
    deckR.position.set(0.44, deckY, 0.06);
    const deckBack = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.024, 0.26), mats.lightSteel);
    deckBack.position.set(0, deckY, 0.42);
    deckL.castShadow = deckR.castShadow = deckBack.castShadow = true;
    azGroup.add(deckL, deckR, deckBack);

    const railPath = [
      [-0.33, deckY, -0.42],
      [-0.55, deckY, -0.42],
      [-0.55, deckY, 0.54],
      [0.55, deckY, 0.54],
      [0.55, deckY, -0.42],
      [0.33, deckY, -0.42],
    ];
    const catwalkRails = new THREE.Mesh(buildMergedTubeTruss(buildHandrailSegments(railPath, 0.24, 0.22), 5), mats.lightSteel);
    catwalkRails.castShadow = true;
    azGroup.add(catwalkRails);

    azGroup.add(buildStairwayGroup([0.42, -0.04, 0.18], [0.44, deckY, -0.36], 0.17, mats.lightSteel, mats.lightSteel));

    // ── 4. 双轴万向节运动学节点（同时支持 XY 正交座架与 A-E 地平座架！） ──
    const xLowerGroup = new THREE.Group();
    xLowerGroup.position.set(0, 0.78, 0); // 俯仰/交叉中心世界高度 = 0.83 + 0.78 = 1.61
    azGroup.add(xLowerGroup);
    DW.xLowerGroup = xLowerGroup;

    const elTiltGroup = new THREE.Group();
    xLowerGroup.add(elTiltGroup);
    DW.elTiltGroup = elTiltGroup;

    const dishScaleGroup = new THREE.Group();
    elTiltGroup.add(dishScaleGroup);
    DW.dishScaleGroup = dishScaleGroup;

    const dishHead = buildReferenceDishHead(mats);
    dishScaleGroup.add(dishHead);

    // ── 5. 体积感 3D 射频波束锥与动态发射相位波前环（挂载于 dishScaleGroup 上随天线指向同步转动） ──
    const beamGroup = new THREE.Group();
    dishScaleGroup.add(beamGroup);
    DW.beamGroup = beamGroup;

    // 开放圆锥体：顶点在原点 (0,0,0)，向 +Y 展开（与 dishHead 局部瞄准轴 +Y 完全一致！）
    const coneGeom = new THREE.ConeGeometry(1, 1, 40, 1, true);
    coneGeom.translate(0, -0.5, 0);
    coneGeom.rotateX(Math.PI); // 翻转使尖端位于 (0,0,0)，开口朝向 +Y (y = 0 .. 1)
    const coneMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x34d399) },
        uOpacity: { value: 0.34 },
      },
      vertexShader: `
        varying float vY;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vY = position.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vY;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          float fade = pow(clamp(1.0 - vY, 0.0, 1.0), 1.35);
          float edge = 0.45 + 0.55 * pow(1.0 - abs(dot(vN, vV)), 1.2);
          gl_FragColor = vec4(uColor, fade * edge * uOpacity);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamConeMesh = new THREE.Mesh(coneGeom, coneMat);
    beamGroup.add(beamConeMesh);
    DW.beamConeMesh = beamConeMesh;

    const coreLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 4.2, 0)]),
      new THREE.LineDashedMaterial({ color: 0x6ee7b7, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0.85 })
    );
    coreLine.computeLineDistances();
    beamGroup.add(coreLine);
    DW.beamCoreLine = coreLine;

    for (let i = 0; i < 5; i++) {
      const ringPts = [];
      for (let k = 0; k <= 40; k++) {
        const a = (k / 40) * TAU_R;
        ringPts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
      }
      const rLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(ringPts),
        new THREE.LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.5, depthWrite: false })
      );
      beamGroup.add(rLine);
      DW.beamRings.push(rLine);
    }

    DW.ready = true;
    return true;
  }

  function updateDishMaskWall(maskList, minElDeg, helpers) {
    if (!DW.ready) return;
    const minEl = clampV(Number(minElDeg) || 0, 0, 89);
    const key = JSON.stringify(maskList || []) + '|minEl=' + minEl.toFixed(1);
    if (key === DW.maskKey) return;
    DW.maskKey = key;
    while (DW.maskWallGroup.children.length) {
      const ch = DW.maskWallGroup.children.pop();
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) ch.material.dispose();
    }

    const rW = 2.36;
    // 起跟仰角 3D 琥珀色参考环（修改站址起跟仰角时实时升降！）
    if (minEl > 0.2) {
      const hMin = clampV((minEl / 90) * 1.65, 0.04, 1.65);
      const minPts = [];
      for (let k = 0; k <= 96; k++) {
        const a = (k / 96) * TAU_R;
        minPts.push(new THREE.Vector3(rW * Math.sin(a), hMin, -rW * Math.cos(a)));
      }
      const minLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(minPts),
        new THREE.LineDashedMaterial({ color: 0xfbbf24, dashSize: 0.10, gapSize: 0.07, transparent: true, opacity: 0.72 })
      );
      minLine.computeLineDistances();
      DW.maskWallGroup.add(minLine);
    }

    if (!maskList || !maskList.length) return;

    const pos = [];
    const topLinePts = [];
    for (let az = 0; az < 360; az += 3) {
      const mEl = helpers.maskElevationAt(maskList, az + 1.5);
      if (mEl <= 0.2) continue;
      const a0 = az * DEG_R, a1 = (az + 3) * DEG_R;
      const h = clampV((mEl / 90) * 1.65, 0.05, 1.65);
      const x0 = rW * Math.sin(a0), z0 = -rW * Math.cos(a0);
      const x1 = rW * Math.sin(a1), z1 = -rW * Math.cos(a1);
      pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, 0, z0, x1, h, z1, x0, h, z0);
      topLinePts.push(new THREE.Vector3(x0, h, z0), new THREE.Vector3(x1, h, z1));
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      const wall = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false })
      );
      DW.maskWallGroup.add(wall);
      DW.maskWallGroup.add(new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(topLinePts),
        new THREE.LineBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.82 })
      ));
    }
  }

  function renderDishWGL(params) {
    if (!initDishWGL()) return false;
    const {
      DISH, visState, activeStation, kin, blocked, now, motion, rf,
      normalizeMask, maskElevationAt, setupCanvas, drawDarkPill,
    } = params;

    const W = DISH.w, H = DISH.h;
    DW.renderer.setSize(W, H, false);
    DW.camera.aspect = W / Math.max(1, H);
    DW.camera.updateProjectionMatrix();

    // 口径缩放比例：塔基与人体走道栏杆保持 1:1 固定尺度，抛物面反射面随口径 D (1.2m ~ 13m+) 真实显著缩放！
    const dScale = clampV(0.38 + 0.255 * Math.sqrt(rf.D), 0.44, 1.38);
    DW.dishScaleGroup.scale.setScalar(dScale);

    // 观测相机保持固定基准视距（不再反向抵消口径缩放，让口径变化一眼可见，同时在 12m+ 超大口径下留足取景余量）
    const camZoom = DISH.zoom || 1.0;
    const dist = (6.85 + Math.max(0, dScale - 1.05) * 1.45) / clampV(camZoom, 0.52, 2.6);
    const pitch = clampV(DISH.pitch, 0.05, 1.18);
    const yaw = DISH.yaw;
    const lookTarget = new THREE.Vector3(0, 1.52, 0);
    DW.camera.position.set(
      lookTarget.x + dist * Math.cos(pitch) * Math.sin(-yaw),
      lookTarget.y + dist * Math.sin(pitch),
      lookTarget.z + dist * Math.cos(pitch) * Math.cos(-yaw)
    );
    DW.camera.lookAt(lookTarget);

    // 实时同步站址遮蔽围墙与起跟仰角门限环
    const maskList = normalizeMask(visState.mask);
    const minElDeg = activeStation ? activeStation.minEl : 0;
    updateDishMaskWall(maskList, minElDeg, { maskElevationAt });

    // ── 统一大地俯仰坐标系 (Geodetic Azimuth 0°~360° / Elevation 0°~90°) ──
    const rawAz = Number.isFinite(DISH.curAz) ? DISH.curAz : (kin && kin.st ? kin.st.az : 35);
    const rawEl = Number.isFinite(DISH.curEl) ? DISH.curEl : (kin && kin.st ? kin.st.el : 48);
    const azDeg = ((rawAz % 360) + 360) % 360;
    const elDeg = clampV(rawEl, 0, 90);
    const azR = azDeg * DEG_R, elR = elDeg * DEG_R;

    DW.azGroup.rotation.y = -azR;
    DW.xLowerGroup.rotation.z = 0;
    DW.elTiltGroup.rotation.x = elR - Math.PI / 2;

    // ── 3D 体积射频主瓣波束锥（锥角与波长/口径 θ_3dB 真实联动，保持世界尺度不随反射面缩放失真） ──
    DW.beamGroup.visible = !!DISH.showBeam;
    if (DISH.showBeam) {
      const beamLen = 4.4 / dScale;
      const coneHalfR = clampV(0.032 + 0.195 * Math.sqrt(rf.theta3dB), 0.036, 1.02) / dScale;
      const colHex = blocked ? 0xf87171 : parseInt(rf.bandInfo.hex.slice(1), 16);

      DW.beamGroup.position.set(0, DW.feedLocalY, 0);
      DW.beamConeMesh.scale.set(coneHalfR, beamLen, coneHalfR);
      DW.beamConeMesh.material.uniforms.uColor.value.setHex(colHex);
      DW.beamConeMesh.material.uniforms.uOpacity.value = blocked ? 0.44 : 0.38;
      DW.beamCoreLine.material.color.setHex(colHex);

      const nActive = rf.fGhz >= 20 ? 5 : (rf.fGhz >= 8 ? 4 : 3);
      for (let i = 0; i < DW.beamRings.length; i++) {
        const ring = DW.beamRings[i];
        if (motion && !blocked && i < nActive) {
          const f = ((now / 1400) + i / nActive) % 1;
          const yPos = 0.15 + f * (beamLen * 0.85);
          const rRing = (yPos / beamLen) * coneHalfR;
          ring.position.y = yPos;
          ring.scale.set(rRing, 1, rRing);
          ring.material.color.setHex(colHex);
          ring.material.opacity = (1 - f) * 0.60;
          ring.visible = true;
        } else {
          ring.visible = false;
        }
      }
    }

    DW.renderer.render(DW.scene, DW.camera);

    // 2D 高清罗盘方位标 + 左上角大地俯仰与射频参数铭牌叠层（无论是否已运行预报，参数始终实时显示！）
    const ov = document.getElementById('dishOverlayCanvas');
    if (ov) {
      const ctx = setupCanvas(ov, W, H);
      ctx.clearRect(0, 0, W, H);

      const dirs = [
        { az: 0, t: 'N 0°', c: '#38bdf8' },
        { az: 90, t: 'E 90°', c: '#cbd5e1' },
        { az: 180, t: 'S 180°', c: '#94a3b8' },
        { az: 270, t: 'W 270°', c: '#cbd5e1' },
      ];
      ctx.font = '600 10px ui-monospace, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const d of dirs) {
        const a = d.az * DEG_R;
        const wp = new THREE.Vector3(2.58 * Math.sin(a), 0.02, -2.58 * Math.cos(a));
        const sp = projectToScreen(wp, DW.camera, W, H);
        if (sp.z < 1 && sp.x > 16 && sp.x < W - 16 && sp.y > 24 && sp.y < H - 8) {
          ctx.fillStyle = d.c;
          ctx.fillText(d.t, sp.x, sp.y);
        }
      }

      const modeTag = DISH.manualOverride ? '手动指向' : (kin && kin.st ? '跟踪锁定' : '待命指向');
      const txt = `${modeTag}  AZ ${azDeg.toFixed(1)}°  EL ${elDeg.toFixed(1)}°`;
      drawDarkPill(ctx, txt, 8, 16, blocked ? '#fca5a5' : '#6ee7b7', W, H);
      const bwTxt = rf.theta3dB < 0.1 ? rf.theta3dB.toFixed(3) : rf.theta3dB.toFixed(2);
      const rfTxt = `${rf.D.toFixed(1)}m · ${rf.bandInfo.key} ${rf.fGhz.toFixed(2)}GHz · G ${rf.gainDbi.toFixed(1)}dBi · θ₃dB ${bwTxt}°`;
      drawDarkPill(ctx, rfTxt, 8, 38, rf.bandInfo.hex, W, H);
    }
    return true;
  }

  function setGlobeMapLayer(layerKey) {
    if (!MAP_LAYERS[layerKey]) return;
    GW.layer = layerKey;
    GW.lastTileKey = '';
  }

  function toggleGlobeTerminator(forceVal) {
    GW.terminatorOn = typeof forceVal === 'boolean' ? forceVal : !GW.terminatorOn;
    return GW.terminatorOn;
  }

  window.SIM3D_WGL = {
    initGlobeWGL,
    syncGlobeOrbitMeshes,
    renderGlobeWGL,
    setGlobeMapLayer,
    toggleGlobeTerminator,
    getState: () => ({ layer: GW.layer, terminatorOn: GW.terminatorOn, currentZ: GW.currentZ }),
    initDishWGL,
    renderDishWGL,
  };
})();
