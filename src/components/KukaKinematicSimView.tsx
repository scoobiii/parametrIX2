import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Camera,
  CheckCircle2,
  Eye,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import {
  KUKA_ROBOT_CATALOG,
  type KukaRobotModelId,
  buildCellObstacles,
  buildWorkpieceSpatialBoxes,
  camPointToCellWorld,
  evaluateToolpathPoseAtProgress,
  getDefaultCellConfig,
  scanToolpathCollisions,
} from '../kernel/kukaKinematics';
import {
  type KukaCellVisualRig,
  type KukaRobotVisualRig,
  buildKukaCellVisualRig,
  buildKukaRobotVisualRig,
  ensureGeometryUvs,
  updateKukaRobotVisualPose,
} from '../kernel/kukaRobotGeometry';
import type {
  CadComponentPart,
  CamSettings,
  EvaluatedMesh,
  ImportedCadModel,
  NurbsSurfaceData,
  ToolpathResult,
} from '../types/cad';

export type KukaCameraPresetId = 'cell-iso' | 'table-focus' | 'tcp-closeup' | 'top-plan';

interface KukaKinematicSimViewProps {
  surface: NurbsSurfaceData;
  meshData: EvaluatedMesh;
  importedModel?: ImportedCadModel | null;
  components?: CadComponentPart[];
  toolpath: ToolpathResult;
  camSettings: CamSettings;
  simPlaying: boolean;
  simProgress: number;
  onTogglePlay: () => void;
  onScrub: (next: number) => void;
  onRestartProcess: () => void;
  onBackToCamWorkbench?: () => void;
}

function createWorkshopFloorTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0c111b';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    const sub = size / 8;
    for (let i = 0; i <= 8; i++) {
      const p = i * sub;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const KukaKinematicSimView: React.FC<KukaKinematicSimViewProps> = ({
  surface,
  meshData,
  importedModel,
  components = [],
  toolpath,
  camSettings,
  simPlaying,
  simProgress,
  onTogglePlay,
  onScrub,
  onRestartProcess,
  onBackToCamWorkbench,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [robotId, setRobotId] = useState<KukaRobotModelId>('kr10-r1100-2');
  const [speedMult, setSpeedMult] = useState<number>(1);
  const [safetyMarginMm, setSafetyMarginMm] = useState<number>(10);
  const [workpieceZOffsetMm, setWorkpieceZOffsetMm] = useState<number>(0);
  const [collisionTestMode, setCollisionTestMode] = useState<boolean>(false);
  const [showCapsules, setShowCapsules] = useState<boolean>(true);
  const [showReachEnvelope, setShowReachEnvelope] = useState<boolean>(false);
  const [showToolpath, setShowToolpath] = useState<boolean>(true);
  const [cameraPreset, setCameraPreset] = useState<KukaCameraPresetId>('cell-iso');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  const [webglError, setWebglError] = useState<string | null>(null);

  const spec = KUKA_ROBOT_CATALOG[robotId];

  const activeWorkpieceBox = useMemo(() => {
    return importedModel && importedModel.positions.length >= 9
      ? importedModel.boundingBox
      : meshData.boundingBox;
  }, [importedModel, meshData.boundingBox]);

  const cellConfig = useMemo(() => {
    const base = getDefaultCellConfig(robotId, activeWorkpieceBox, {
      safetyMarginMm,
      collisionTestMode,
    });
    return {
      ...base,
      workpieceOffsetMm: [
        base.workpieceOffsetMm[0],
        base.workpieceOffsetMm[1] + workpieceZOffsetMm,
        base.workpieceOffsetMm[2],
      ] as [number, number, number],
    };
  }, [robotId, activeWorkpieceBox, safetyMarginMm, collisionTestMode, workpieceZOffsetMm]);

  const workpieceSpatial = useMemo(
    () => buildWorkpieceSpatialBoxes(meshData, importedModel, cellConfig.workpieceOffsetMm),
    [meshData, importedModel, cellConfig.workpieceOffsetMm]
  );

  const cellObstacles = useMemo(
    () => buildCellObstacles(cellConfig, workpieceSpatial.worldBox, workpieceSpatial.subBoxes),
    [cellConfig, workpieceSpatial]
  );

  const trajectoryScan = useMemo(
    () =>
      scanToolpathCollisions({
        toolpath,
        spec,
        cellConfig,
        obstacles: cellObstacles,
      }),
    [toolpath, spec, cellConfig, cellObstacles]
  );

  const currentPose = useMemo(
    () =>
      evaluateToolpathPoseAtProgress({
        toolpath,
        progress: simProgress,
        spec,
        cellConfig,
        obstacles: cellObstacles,
      }),
    [toolpath, simProgress, spec, cellConfig, cellObstacles]
  );

  // Refs synced to Three.js render loop
  const sceneStateRef = useRef({
    spec,
    cellConfig,
    cellObstacles,
    toolpath,
    pointStatuses: trajectoryScan.pointStatuses,
    simPlaying,
    simProgress,
    speedMult,
    showCapsules,
    showReachEnvelope,
    showToolpath,
    cameraPreset,
  });
  sceneStateRef.current = {
    spec,
    cellConfig,
    cellObstacles,
    toolpath,
    pointStatuses: trajectoryScan.pointStatuses,
    simPlaying,
    simProgress,
    speedMult,
    showCapsules,
    showReachEnvelope,
    showToolpath,
    cameraPreset,
  };

  const onScrubRef = useRef(onScrub);
  onScrubRef.current = onScrub;

  const threeApiRef = useRef<{
    requestRender: () => void;
    rebuildRobotAndCell: () => void;
    rebuildWorkpiece: () => void;
    rebuildToolpathLines: () => void;
    applyCameraPreset: (preset: KukaCameraPresetId) => void;
    updatePoseFromState: (progress: number) => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL2 indisponível.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 900, container.clientHeight || 620);

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('data-testid', 'kuka-sim-canvas');
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0a0e16');
    scene.fog = new THREE.FogExp2('#0a0e16', 0.00018);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    const envTex = pmrem.fromScene(envScene, 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = isSoftwareGl ? 0.5 : 0.85;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      40,
      (container.clientWidth || 900) / (container.clientHeight || 620),
      2,
      12000
    );

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 80;
    controls.maxDistance = 6000;
    controls.maxPolarAngle = Math.PI * 0.495;

    // 3-point + hemisphere industrial cell lighting
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.55);
    keyLight.position.set(680, 1250, 740);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 100;
    keyLight.shadow.camera.far = 4200;
    const sd = 1350;
    keyLight.shadow.camera.left = -sd;
    keyLight.shadow.camera.right = sd;
    keyLight.shadow.camera.top = sd;
    keyLight.shadow.camera.bottom = -sd;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xcbd5e1, 0.75);
    fillLight.position.set(-720, 480, 620);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-540, 680, -820);
    scene.add(rimLight);

    const floorTex = createWorkshopFloorTexture(
      isSoftwareGl ? 0 : Math.min(4, renderer.capabilities.getMaxAnisotropy())
    );
    const floorGeo = ensureGeometryUvs(new THREE.PlaneGeometry(6000, 6000));
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.86,
      metalness: 0.14,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const axesHelper = new THREE.AxesHelper(160);
    axesHelper.position.set(0, 1, 0);
    scene.add(axesHelper);

    const dynamicRoot = new THREE.Group();
    const workpieceGroup = new THREE.Group();
    const toolpathGroup = new THREE.Group();
    scene.add(dynamicRoot, workpieceGroup, toolpathGroup);

    // TCP Laser Crosshair Ring
    const tcpRing = new THREE.Mesh(
      new THREE.RingGeometry(7, 11, 24),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide })
    );
    tcpRing.rotation.x = -Math.PI / 2;
    scene.add(tcpRing);

    let robotRig: KukaRobotVisualRig | null = null;
    let cellRig: KukaCellVisualRig | null = null;

    const rebuildRobotAndCell = () => {
      if (robotRig) {
        dynamicRoot.remove(robotRig.root);
        robotRig.dispose();
        robotRig = null;
      }
      if (cellRig) {
        dynamicRoot.remove(cellRig.root);
        cellRig.dispose();
        cellRig = null;
      }
      const st = sceneStateRef.current;
      robotRig = buildKukaRobotVisualRig(st.spec, isSoftwareGl);
      cellRig = buildKukaCellVisualRig(st.cellConfig, st.cellObstacles, isSoftwareGl);
      dynamicRoot.add(robotRig.root, cellRig.root);
    };

    const disposeGroupChildren = (grp: THREE.Group) => {
      while (grp.children.length > 0) {
        const ch = grp.children[0];
        grp.remove(ch);
        ch.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) {
            if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
            else m.material.dispose();
          }
        });
      }
    };

    const rebuildWorkpiece = () => {
      disposeGroupChildren(workpieceGroup);
      const off = sceneStateRef.current.cellConfig.workpieceOffsetMm;
      workpieceGroup.position.set(off[0], off[1], off[2]);

      const partMat = new THREE.MeshPhysicalMaterial({
        color: 0xcbd5e1,
        metalness: 0.86,
        roughness: 0.24,
        clearcoat: 0.28,
        side: THREE.DoubleSide,
      });

      if (importedModel && importedModel.positions.length >= 9) {
        if (components.length > 0) {
          for (const comp of components) {
            if (!comp.positions || comp.positions.length < 9) continue;
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(comp.positions, 3));
            if (comp.normals && comp.normals.length === comp.positions.length) {
              g.setAttribute('normal', new THREE.BufferAttribute(comp.normals, 3));
            }
            ensureGeometryUvs(g);
            const m = new THREE.Mesh(g, partMat.clone());
            m.castShadow = !isSoftwareGl;
            m.receiveShadow = true;
            workpieceGroup.add(m);
          }
        } else {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(importedModel.positions, 3));
          if (importedModel.normals.length === importedModel.positions.length) {
            g.setAttribute('normal', new THREE.BufferAttribute(importedModel.normals, 3));
          }
          ensureGeometryUvs(g);
          const m = new THREE.Mesh(g, partMat);
          m.castShadow = !isSoftwareGl;
          m.receiveShadow = true;
          workpieceGroup.add(m);
        }
      } else {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
        g.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
        const m = new THREE.Mesh(g, partMat);
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        workpieceGroup.add(m);
      }
    };

    const rebuildToolpathLines = () => {
      disposeGroupChildren(toolpathGroup);
      const st = sceneStateRef.current;
      toolpathGroup.visible = st.showToolpath;
      const pts = st.toolpath.points;
      if (pts.length < 2) return;

      const safeCoords: number[] = [];
      const rapidCoords: number[] = [];
      const warnCoords: number[] = [];
      const colCoords: number[] = [];

      for (let i = 1; i < pts.length; i++) {
        const p0 = camPointToCellWorld(pts[i - 1], st.cellConfig).tcpWorld;
        const p1 = camPointToCellWorld(pts[i], st.cellConfig).tcpWorld;
        const st0 = st.pointStatuses[i - 1] ?? 'ok';
        const st1 = st.pointStatuses[i] ?? 'ok';

        let bucket = safeCoords;
        if (st0 === 'collision' || st1 === 'collision') {
          bucket = colCoords;
        } else if (st0 === 'warning' || st1 === 'warning') {
          bucket = warnCoords;
        } else if (pts[i].rapid) {
          bucket = rapidCoords;
        }
        bucket.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
      }

      const pushSegs = (coords: number[], hex: number, opacity: number) => {
        if (coords.length < 6) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
        const mat = new THREE.LineBasicMaterial({ color: hex, transparent: opacity < 1, opacity });
        toolpathGroup.add(new THREE.LineSegments(g, mat));
      };

      pushSegs(rapidCoords, 0xfbbf24, 0.48);
      pushSegs(safeCoords, 0x22d3ee, 0.88);
      pushSegs(warnCoords, 0xf97316, 0.95);
      pushSegs(colCoords, 0xef4444, 1.0);
    };

    const updatePoseFromState = (progress: number) => {
      if (!robotRig || !cellRig) return;
      const st = sceneStateRef.current;
      const report = evaluateToolpathPoseAtProgress({
        toolpath: st.toolpath,
        progress,
        spec: st.spec,
        cellConfig: st.cellConfig,
        obstacles: st.cellObstacles,
      });
      if (!report) return;

      updateKukaRobotVisualPose(
        robotRig,
        st.spec,
        report.kinematics,
        report.collision,
        st.showCapsules,
        st.showReachEnvelope
      );

      tcpRing.position.set(report.tcpWorld[0], report.tcpWorld[1] + 1, report.tcpWorld[2]);
      (tcpRing.material as THREE.MeshBasicMaterial).color.setHex(
        report.collision.status === 'collision'
          ? 0xef4444
          : report.collision.status === 'warning'
            ? 0xf59e0b
            : 0x22d3ee
      );

      // Update colliding fixture clamps / table colors
      cellRig.obstacleMeshes.forEach((mesh, obsId) => {
        const isHit = report.collision.offendingObstacleIds.includes(obsId);
        if (isHit) {
          mesh.material = cellRig!.collisionObstacleMat;
        } else if (obsId.startsWith('fixture-clamp')) {
          mesh.material = cellRig!.clampMat;
        } else {
          mesh.material = cellRig!.baseObstacleMat;
        }
      });
    };

    const applyCameraPreset = (preset: KukaCameraPresetId) => {
      const st = sceneStateRef.current;
      const bx = st.spec.baseOffsetXMm;
      const tblY = st.cellConfig.tableTopYMm;
      const span = Math.abs(bx);

      if (preset === 'cell-iso') {
        controls.target.set(bx * 0.4, tblY * 1.05, 0);
        camera.position.set(bx * 0.25 + span * 0.92, tblY + span * 0.9, span * 1.25);
      } else if (preset === 'table-focus') {
        controls.target.set(0, tblY + 75, 0);
        camera.position.set(310, tblY + 280, 440);
      } else if (preset === 'tcp-closeup') {
        const pose = evaluateToolpathPoseAtProgress({
          toolpath: st.toolpath,
          progress: st.simProgress,
          spec: st.spec,
          cellConfig: st.cellConfig,
          obstacles: st.cellObstacles,
        });
        const t = pose?.tcpWorld ?? [0, tblY + 80, 0];
        controls.target.set(t[0], t[1] + 25, t[2]);
        camera.position.set(t[0] + 190, t[1] + 145, t[2] + 225);
      } else {
        controls.target.set(bx * 0.42, tblY, 0);
        camera.position.set(bx * 0.42, tblY + span * 1.75, 12);
      }
      controls.update();
    };

    rebuildRobotAndCell();
    rebuildWorkpiece();
    rebuildToolpathLines();
    updatePoseFromState(sceneStateRef.current.simProgress);
    applyCameraPreset(sceneStateRef.current.cameraPreset);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let playingActive = sceneStateRef.current.simPlaying;
    let lastTime = performance.now();
    let localProgress = sceneStateRef.current.simProgress;

    const glCtx = renderer.getContext() as WebGL2RenderingContext;
    const afterDraw = (cb: () => void) => {
      if (typeof glCtx.fenceSync === 'function') {
        const sync = glCtx.fenceSync(glCtx.SYNC_GPU_COMMANDS_COMPLETE, 0);
        glCtx.flush();
        const poll = () => {
          const st = sync && glCtx.getSyncParameter(sync, glCtx.SYNC_STATUS);
          if (st === glCtx.UNSIGNALED) {
            frameId = window.setTimeout(poll, 6);
          } else {
            if (sync) glCtx.deleteSync(sync);
            frameId = window.setTimeout(cb, isSoftwareGl ? 65 : 16);
          }
        };
        frameId = window.setTimeout(poll, 4);
      } else {
        frameId = window.setTimeout(cb, isSoftwareGl ? 70 : 16);
      }
    };

    const renderOnce = () => {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      controls.update();
      renderer.render(scene, camera);
      renderBusy = false;
      if (renderDirty) {
        renderDirty = false;
        requestRender();
      }
    };

    const requestRender = () => {
      if (frameId || playingActive) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        renderOnce();
      });
    };

    const stepPlayback = () => {
      frameId = 0;
      if (!sceneStateRef.current.simPlaying) {
        playingActive = false;
        renderOnce();
        return;
      }
      const now = performance.now();
      const dt = Math.min(0.12, (now - lastTime) / 1000);
      lastTime = now;

      localProgress = (localProgress + dt * 0.055 * sceneStateRef.current.speedMult) % 1;
      onScrubRef.current(localProgress);
      updatePoseFromState(localProgress);
      controls.update();
      renderer.render(scene, camera);
      afterDraw(stepPlayback);
    };

    const startPlayback = () => {
      if (playingActive) return;
      playingActive = true;
      localProgress = sceneStateRef.current.simProgress;
      lastTime = performance.now();
      if (frameId) {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
        frameId = 0;
      }
      stepPlayback();
    };

    controls.addEventListener('change', requestRender);

    const onResize = () => {
      const w = container.clientWidth || 900;
      const h = container.clientHeight || 620;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    const resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(container);

    threeApiRef.current = {
      requestRender,
      rebuildRobotAndCell,
      rebuildWorkpiece,
      rebuildToolpathLines,
      applyCameraPreset,
      updatePoseFromState: (p: number) => {
        localProgress = p;
        updatePoseFromState(p);
        if (sceneStateRef.current.simPlaying) startPlayback();
        else {
          playingActive = false;
          requestRender();
        }
      },
    };

    if (playingActive) startPlayback();
    else renderOnce();

    return () => {
      playingActive = false;
      if (frameId) {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
      }
      resizeObs.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      robotRig?.dispose();
      cellRig?.dispose();
      disposeGroupChildren(workpieceGroup);
      disposeGroupChildren(toolpathGroup);
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
      threeApiRef.current = null;
    };
  }, [importedModel, components, meshData]);

  // Rebuild robot & cell geometry when robot model, collision test mode, or workpiece offset changes
  useEffect(() => {
    const api = threeApiRef.current;
    if (!api) return;
    api.rebuildRobotAndCell();
    api.rebuildWorkpiece();
    api.rebuildToolpathLines();
    api.updatePoseFromState(simProgress);
    api.requestRender();
  }, [robotId, cellConfig, cellObstacles, trajectoryScan]);

  // Update pose & overlays when scrubbing, playing, or toggling overlays
  useEffect(() => {
    const api = threeApiRef.current;
    if (!api) return;
    api.rebuildToolpathLines();
    api.updatePoseFromState(simProgress);
    api.requestRender();
  }, [simProgress, simPlaying, showCapsules, showReachEnvelope, showToolpath]);

  // Update camera preset cleanly on demand
  useEffect(() => {
    const api = threeApiRef.current;
    if (!api) return;
    api.applyCameraPreset(cameraPreset);
    api.requestRender();
  }, [cameraPreset, cameraTrigger, robotId]);

  const collisionStatus = currentPose?.collision.status ?? 'ok';
  const activePoint = toolpath.points[currentPose?.index ?? 0];

  return (
    <div
      className="w-full h-full flex flex-col bg-[#0b0e14] text-slate-100 overflow-hidden"
      data-testid="kuka-kinematic-sim-view"
    >
      {/* Top Kinematic Cell Control Strip */}
      <div className="px-3 py-2 border-b border-white/10 bg-[#111620] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          {onBackToCamWorkbench && (
            <button
              type="button"
              onClick={onBackToCamWorkbench}
              className="px-2.5 py-1.5 text-xs font-medium bg-[#0c1017] border border-white/15 hover:border-sky-400/50 text-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Painel CAM
            </button>
          )}
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-500/15 border border-amber-400/40 rounded-lg">
            <Bot className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-xs font-semibold text-amber-100">
              Célula Cinemática 6-Eixos KUKA
            </span>
          </div>

          <select
            aria-label="Modelo Robô KUKA"
            value={robotId}
            onChange={(e) => setRobotId(e.target.value as KukaRobotModelId)}
            className="px-2.5 py-1.5 text-xs bg-[#0c1017] border border-white/15 rounded-lg text-slate-100 outline-none cursor-pointer"
          >
            {Object.values(KUKA_ROBOT_CATALOG).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} (Alcance {m.reachMm} mm)
              </option>
            ))}
          </select>
        </div>

        {/* Camera & Overlay Toggles */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1 bg-[#0c1017] p-0.5 rounded-lg border border-white/10">
            {(
              [
                { id: 'cell-iso', label: 'Célula Iso' },
                { id: 'table-focus', label: 'Mesa & Peça' },
                { id: 'tcp-closeup', label: 'Cabeçote / TCP' },
                { id: 'top-plan', label: 'Topo' },
              ] as const
            ).map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => {
                  setCameraPreset(cam.id);
                  setCameraTrigger((n) => n + 1);
                }}
                className={`px-2 py-1 text-[11px] font-medium rounded flex items-center gap-1 cursor-pointer ${
                  cameraPreset === cam.id
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Camera className="w-3 h-3" />
                {cam.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCapsules((v) => !v)}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-lg border flex items-center gap-1 cursor-pointer ${
              showCapsules
                ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                : 'border-white/12 text-slate-400'
            }`}
          >
            <Eye className="w-3 h-3" />
            Cápsulas Colisão
          </button>

          <button
            type="button"
            onClick={() => setShowReachEnvelope((v) => !v)}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-lg border cursor-pointer ${
              showReachEnvelope
                ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                : 'border-white/12 text-slate-400'
            }`}
          >
            Envelope
          </button>

          <button
            type="button"
            data-testid="kuka-collision-test-toggle"
            onClick={() => setCollisionTestMode((v) => !v)}
            className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border flex items-center gap-1 cursor-pointer transition-colors ${
              collisionTestMode
                ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                : 'border-white/15 bg-[#0c1017] text-slate-300 hover:border-amber-400/50'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {collisionTestMode ? 'Colisão Grampo: ATIVA' : 'Testar Colisão Grampo'}
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Dominant 3D Viewport + Kinematic/Collision Inspector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left/Center: 3D Kinematic Canvas + Bottom Scrubber */}
        <div className="flex-1 min-w-0 min-h-[340px] flex flex-col relative bg-[#0a0e16]">
          <div ref={mountRef} className="flex-1 min-h-0 w-full relative">
            {webglError && (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-sm text-rose-300 bg-[#0b0e14]/90">
                {webglError}
              </div>
            )}
          </div>

          {/* Floating Compact Part & Spec Label (Top-Left of 3D Canvas) */}
          <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5 max-w-[340px]">
            <div className="px-3 py-2 rounded-lg bg-[#0d121b]/88 border border-white/12 backdrop-blur-sm text-xs">
              <div className="font-semibold text-slate-100 truncate">
                {importedModel?.filename || surface.name} · {spec.name}
              </div>
              <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                {spec.flangeStandard} · ±{spec.repeatabilityMm} mm · {toolpath.points.length} pts
              </div>
            </div>
          </div>

          {/* Floating Real-Time Collision Badge (Top-Right of 3D Canvas) */}
          <div
            data-testid="kuka-live-collision-badge"
            className={`pointer-events-none absolute top-3 right-3 px-3 py-2 rounded-lg border backdrop-blur-sm text-xs flex items-center gap-2 ${
              collisionStatus === 'collision'
                ? 'bg-rose-950/90 border-rose-400/70 text-rose-100'
                : collisionStatus === 'warning'
                  ? 'bg-amber-950/90 border-amber-400/70 text-amber-100'
                  : 'bg-emerald-950/85 border-emerald-400/60 text-emerald-100'
            }`}
          >
            {collisionStatus === 'collision' ? (
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            ) : collisionStatus === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <div>
              <div className="font-semibold">
                {collisionStatus === 'collision'
                  ? 'COLISÃO DETECTADA'
                  : collisionStatus === 'warning'
                    ? 'ATENÇÃO: FOLGA CRÍTICA'
                    : 'TRAJETÓRIA LIVRE DE COLISÃO'}
              </div>
              <div className="text-[11px] font-mono-tabular opacity-90">
                Folga mín: {currentPose?.collision.minClearanceMm.toFixed(1) ?? '—'} mm
              </div>
            </div>
          </div>

          {/* Bottom Playback & Collision Timeline Bar */}
          <div className="px-4 py-2.5 border-t border-white/10 bg-[#111620] space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="kuka-play-toggle"
                  onClick={onTogglePlay}
                  className="px-3 py-1.5 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  {simPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {simPlaying ? 'Pausar' : 'Simular KUKA'}
                </button>
                <button
                  type="button"
                  onClick={onRestartProcess}
                  className="px-2.5 py-1.5 text-xs font-medium bg-[#0c1017] border border-white/12 hover:border-white/25 text-slate-200 rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  0%
                </button>
                <div className="flex items-center gap-0.5 bg-[#0c1017] border border-white/10 rounded-lg p-0.5 text-[11px]">
                  {[0.5, 1, 2, 4].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setSpeedMult(spd)}
                      className={`px-2 py-0.5 rounded font-mono-tabular cursor-pointer ${
                        speedMult === spd
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs font-mono-tabular text-slate-300">
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    activePoint?.rapid
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                      : 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                  }`}
                >
                  {activePoint?.rapid ? 'G00 RÁPIDO' : 'G01 CORTE'}
                </span>
                <span>
                  Pt {(currentPose?.index ?? 0) + 1}/{Math.max(1, toolpath.points.length)}
                </span>
                <span className="text-sky-300">{Math.round(simProgress * 100)}%</span>
              </div>
            </div>

            {/* Collision-Annotated Timeline Strip */}
            <div className="space-y-1">
              <div className="relative h-2 w-full rounded bg-[#090d14] overflow-hidden border border-white/10">
                {trajectoryScan.summary.waypointEvents.map((ev) => (
                  <button
                    key={`tick-${ev.index}`}
                    type="button"
                    title={`Pt ${ev.index + 1}: ${ev.reason}`}
                    onClick={() => onScrub(ev.progress)}
                    style={{ left: `${(ev.progress * 100).toFixed(2)}%` }}
                    className={`absolute top-0 bottom-0 w-1.5 -translate-x-1/2 cursor-pointer ${
                      ev.status === 'collision' ? 'bg-rose-500' : 'bg-amber-400'
                    }`}
                  />
                ))}
                <div
                  style={{ width: `${(simProgress * 100).toFixed(2)}%` }}
                  className="h-full bg-cyan-400/45 pointer-events-none"
                />
              </div>
              <input
                type="range"
                aria-label="Linha do tempo simulação KUKA"
                className="cad-slider w-full"
                min={0}
                max={1}
                step={0.002}
                value={simProgress}
                onChange={(e) => onScrub(parseFloat(e.target.value))}
              />
            </div>
          </div>
        </div>

        {/* Right Side: Real-Time Joint Kinematics & Collision Telemetry Inspector */}
        <aside className="w-full lg:w-[360px] xl:w-[390px] border-t lg:border-t-0 lg:border-l border-white/10 bg-[#111620] flex flex-col shrink-0 overflow-y-auto">
          <div className="p-4 space-y-4">
            {/* Live Verdict Card */}
            <section
              className={`p-3 rounded-lg border space-y-1.5 ${
                collisionStatus === 'collision'
                  ? 'bg-rose-950/35 border-rose-500/50'
                  : collisionStatus === 'warning'
                    ? 'bg-amber-950/30 border-amber-500/45'
                    : 'bg-emerald-950/25 border-emerald-500/40'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-slate-100">Verificação de Colisão em Tempo Real</span>
                <span
                  className={`font-mono-tabular ${
                    collisionStatus === 'collision'
                      ? 'text-rose-300'
                      : collisionStatus === 'warning'
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                  }`}
                >
                  {currentPose?.collision.minClearanceMm.toFixed(1) ?? '—'} mm
                </span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                {currentPose?.collision.summaryText ?? 'Aguardando pontos de trajetória CAM.'}
              </p>
            </section>

            {/* Full Trajectory Pre-Scan Summary */}
            <section className="p-3 bg-[#0c1017] border border-white/10 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300 flex items-center gap-1.5">
                  <Gauge className="w-3.5 h-3.5 text-sky-400" />
                  Varredura Completa ({trajectoryScan.summary.totalPoints} pts)
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  Mín: {trajectoryScan.summary.minClearanceMm.toFixed(1)} mm
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center text-xs font-mono-tabular">
                <div className="p-1.5 rounded bg-emerald-500/10 border border-emerald-500/30">
                  <div className="text-[10px] text-emerald-300">Seguros</div>
                  <div className="font-semibold text-emerald-100">
                    {trajectoryScan.summary.safeCount}
                  </div>
                </div>
                <div className="p-1.5 rounded bg-amber-500/10 border border-amber-500/30">
                  <div className="text-[10px] text-amber-300">Alertas</div>
                  <div className="font-semibold text-amber-100">
                    {trajectoryScan.summary.warningCount}
                  </div>
                </div>
                <div
                  data-testid="kuka-scan-collision-count"
                  className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30"
                >
                  <div className="text-[10px] text-rose-300">Colisões</div>
                  <div className="font-semibold text-rose-100">
                    {trajectoryScan.summary.collisionCount}
                  </div>
                </div>
              </div>
            </section>

            {/* Live Joint Angles A1..A6 */}
            <section className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Eixos Cinemáticos KUKA (A1–A6)</span>
                <span className="text-[10px] font-mono-tabular text-slate-400">
                  Alcance {currentPose?.kinematics.reachRatioPct ?? 0}%
                </span>
              </div>
              <div className="space-y-1.5" data-testid="kuka-joints-panel">
                {(currentPose?.kinematics.joints ?? []).map((j) => {
                  const pct = Math.min(100, Math.max(0, ((j.angleDeg - j.minDeg) / Math.max(1, j.maxDeg - j.minDeg)) * 100));
                  return (
                    <div
                      key={j.axis}
                      className="p-2 bg-[#0c1017] border border-white/8 rounded-lg space-y-1"
                    >
                      <div className="flex items-center justify-between text-xs font-mono-tabular">
                        <span className="font-semibold text-slate-200">{j.axis}</span>
                        <span
                          className={
                            !j.inLimit
                              ? 'text-rose-400 font-semibold'
                              : j.utilizationPct > 88
                                ? 'text-amber-300'
                                : 'text-cyan-300'
                          }
                        >
                          {j.angleDeg.toFixed(1)}°
                        </span>
                        <span className="text-[10px] text-slate-500">
                          [{j.minDeg}° .. {j.maxDeg}°]
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded bg-slate-800 overflow-hidden">
                        <div
                          style={{ width: `${pct.toFixed(1)}%` }}
                          className={`h-full transition-all duration-75 ${
                            !j.inLimit
                              ? 'bg-rose-500'
                              : j.utilizationPct > 88
                                ? 'bg-amber-400'
                                : 'bg-cyan-400'
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* TCP & Cell Calibration Sliders */}
            <section className="p-3 bg-[#0c1017] border border-white/10 rounded-lg space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300 flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                  Parâmetros da Célula & Folga
                </span>
                <span className="text-[10px] font-mono-tabular text-slate-400">
                  {camSettings.postFormat.toUpperCase()}
                </span>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">Margem de Segurança (Near-Miss)</span>
                  <span className="font-mono-tabular text-slate-200">{safetyMarginMm} mm</span>
                </div>
                <input
                  type="range"
                  className="cad-slider w-full"
                  min={2}
                  max={25}
                  step={1}
                  value={safetyMarginMm}
                  onChange={(e) => setSafetyMarginMm(parseInt(e.target.value, 10))}
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">Altura Calço / Offset Z Peça</span>
                  <span className="font-mono-tabular text-slate-200">
                    {workpieceZOffsetMm >= 0 ? `+${workpieceZOffsetMm}` : workpieceZOffsetMm} mm
                  </span>
                </div>
                <input
                  type="range"
                  className="cad-slider w-full"
                  min={-30}
                  max={40}
                  step={2}
                  value={workpieceZOffsetMm}
                  onChange={(e) => setWorkpieceZOffsetMm(parseInt(e.target.value, 10))}
                />
              </div>

              {currentPose && (
                <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-white/8 text-[11px] font-mono-tabular">
                  <div>
                    <div className="text-[10px] text-slate-500">TCP X</div>
                    <div className="text-slate-200">{currentPose.tcpWorld[0].toFixed(1)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">TCP Y</div>
                    <div className="text-slate-200">{currentPose.tcpWorld[2].toFixed(1)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">TCP Z</div>
                    <div className="text-slate-200">{currentPose.tcpWorld[1].toFixed(1)}</div>
                  </div>
                </div>
              )}
            </section>

            {/* Clickable Collision / Warning Event Log */}
            {trajectoryScan.summary.waypointEvents.length > 0 && (
              <section className="space-y-2">
                <div className="text-xs font-medium text-slate-300">
                  Ocorrências Detectadas (Clique para Saltar)
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {trajectoryScan.summary.waypointEvents.slice(0, 16).map((ev) => (
                    <button
                      key={`evt-${ev.index}`}
                      type="button"
                      onClick={() => onScrub(ev.progress)}
                      className={`w-full text-left p-2 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                        ev.status === 'collision'
                          ? 'bg-rose-950/35 border-rose-500/45 hover:border-rose-400 text-rose-100'
                          : 'bg-amber-950/30 border-amber-500/40 hover:border-amber-400 text-amber-100'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono-tabular font-semibold">
                        <span>
                          Pt {ev.index + 1} · {ev.status === 'collision' ? 'COLISÃO' : 'ALERTA'}
                        </span>
                        <span>{ev.clearanceMm.toFixed(1)} mm</span>
                      </div>
                      <div className="text-[10px] opacity-85 truncate mt-0.5">{ev.reason}</div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
