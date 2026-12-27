import * as THREE from 'three';
import type {
  CellObstacleBox,
  CollisionCheckResult,
  KukaCellConfig,
  KukaKinematicsSolution,
  KukaRobotSpec,
} from './kukaKinematics';
import { buildRobotLinkCapsules } from './kukaKinematics';

export interface KukaRobotVisualRig {
  root: THREE.Group;
  carouselGroup: THREE.Group;
  upperArmGroup: THREE.Group;
  forearmGroup: THREE.Group;
  wristRollGroup: THREE.Group;
  wristPitchGroup: THREE.Group;
  spindleSpinGroup: THREE.Group;
  reachSphere: THREE.Mesh;
  capsulesGroup: THREE.Group;
  contactMarkerGroup: THREE.Group;
  contactSphereA: THREE.Mesh;
  contactSphereB: THREE.Mesh;
  clearanceLine: THREE.Line;
  partGroups: Record<string, THREE.Object3D>;
  materials: {
    orangePaint: THREE.MeshPhysicalMaterial;
    darkCast: THREE.MeshStandardMaterial;
    brushedSteel: THREE.MeshStandardMaterial;
    anodizedBody: THREE.MeshStandardMaterial;
    carbideTool: THREE.MeshStandardMaterial;
    cableRubber: THREE.MeshStandardMaterial;
    collisionHighlight: THREE.MeshStandardMaterial;
    warningHighlight: THREE.MeshStandardMaterial;
  };
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  dispose: () => void;
}

export interface KukaCellVisualRig {
  root: THREE.Group;
  clampMeshes: Map<string, THREE.Object3D>;
  obstacleMeshes: Map<string, THREE.Mesh>;
  baseObstacleMat: THREE.MeshStandardMaterial;
  clampMat: THREE.MeshStandardMaterial;
  collisionObstacleMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * Guarantees a valid non-degenerate UV buffer exists on any BufferGeometry (prevents SwiftShader NaN tangents).
 */
export function ensureGeometryUvs(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  if (!geo.getAttribute('uv')) {
    const pos = geo.getAttribute('position');
    if (pos) {
      const uvs = new Float32Array(pos.count * 2);
      geo.computeBoundingBox();
      const box = geo.boundingBox;
      const sx = box ? Math.max(1e-3, box.max.x - box.min.x) : 100;
      const sy = box ? Math.max(1e-3, box.max.y - box.min.y) : 100;
      const ox = box ? box.min.x : 0;
      const oy = box ? box.min.y : 0;
      for (let i = 0; i < pos.count; i++) {
        uvs[i * 2] = (pos.getX(i) - ox) / sx;
        uvs[i * 2 + 1] = (pos.getY(i) - oy) / sy;
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
  }
  return geo;
}

function createSymmetricExtrude(
  shape: THREE.Shape,
  depth: number,
  bevelSize: number,
  bevelThickness: number
): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize,
    bevelThickness,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth * 0.5);
  return ensureGeometryUvs(geo);
}

function createBoltRing(
  parent: THREE.Object3D,
  count: number,
  ringRadius: number,
  boltRadius: number,
  boltHeight: number,
  axis: 'y' | 'x',
  offsetAlongAxis: number,
  material: THREE.Material
): void {
  const headGeo = ensureGeometryUvs(new THREE.CylinderGeometry(boltRadius, boltRadius, boltHeight, 8));
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2;
    const m = new THREE.Mesh(headGeo, material);
    if (axis === 'y') {
      m.position.set(Math.cos(ang) * ringRadius, offsetAlongAxis, Math.sin(ang) * ringRadius);
    } else {
      m.rotation.z = Math.PI / 2;
      m.position.set(offsetAlongAxis, Math.cos(ang) * ringRadius, Math.sin(ang) * ringRadius);
    }
    parent.add(m);
  }
}

/**
 * Builds an authentic multi-component GrabCAD-grade parametric KUKA 6-axis industrial robot assembly
 * normalized strictly from KukaRobotSpec millimeter dimensions.
 */
export function buildKukaRobotVisualRig(
  spec: KukaRobotSpec,
  isSoftwareGl: boolean
): KukaRobotVisualRig {
  const root = new THREE.Group();
  root.position.set(spec.baseOffsetXMm, 0, 0);

  const orangePaint = new THREE.MeshPhysicalMaterial({
    color: 0xf97316, // KUKA Traffic Orange RAL 2003
    metalness: 0.22,
    roughness: 0.32,
    clearcoat: 0.48,
    clearcoatRoughness: 0.24,
  });
  const darkCast = new THREE.MeshStandardMaterial({
    color: 0x161d29, // KUKA Charcoal Cast Iron / Servo Covers
    metalness: 0.72,
    roughness: 0.46,
  });
  const brushedSteel = new THREE.MeshStandardMaterial({
    color: 0xd8e0ea, // Ground ISO 9409-1 Steel Flange & Bearing Rings
    metalness: 0.92,
    roughness: 0.2,
  });
  const anodizedBody = new THREE.MeshStandardMaterial({
    color: 0x334155, // Finned Electrospindle Jacket
    metalness: 0.78,
    roughness: 0.3,
  });
  const carbideTool = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9, // Solid Carbide / TiAlN Cutter
    metalness: 0.94,
    roughness: 0.16,
  });
  const cableRubber = new THREE.MeshStandardMaterial({
    color: 0x0b0f17, // Corrugated Dress-Pack Conduit
    metalness: 0.12,
    roughness: 0.82,
  });
  const collisionHighlight = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0x991b1b,
    emissiveIntensity: 0.55,
    metalness: 0.35,
    roughness: 0.35,
  });
  const warningHighlight = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0x92400e,
    emissiveIntensity: 0.35,
    metalness: 0.35,
    roughness: 0.35,
  });

  const s = spec.linkRadiiMm;
  const partGroups: Record<string, THREE.Object3D> = {};

  // =========================================================================
  // 1) PEDESTAL & BASE (J0)
  // =========================================================================
  const pedestalGroup = new THREE.Group();
  partGroups['robot-pedestal'] = pedestalGroup;
  root.add(pedestalGroup);

  const pedProfile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(s.pedestal * 1.48, 0),
    new THREE.Vector2(s.pedestal * 1.48, 18),
    new THREE.Vector2(s.pedestal * 1.15, 28),
    new THREE.Vector2(s.pedestal * 0.92, spec.pedestalHeightMm - 26),
    new THREE.Vector2(s.pedestal * 1.18, spec.pedestalHeightMm - 18),
    new THREE.Vector2(s.pedestal * 1.18, spec.pedestalHeightMm),
    new THREE.Vector2(0, spec.pedestalHeightMm),
  ];
  const pedMesh = new THREE.Mesh(
    ensureGeometryUvs(new THREE.LatheGeometry(pedProfile, 32)),
    darkCast
  );
  pedMesh.castShadow = !isSoftwareGl;
  pedMesh.receiveShadow = true;
  pedestalGroup.add(pedMesh);

  // 4 Structural Gusset Ribs around pedestal
  const ribShape = new THREE.Shape();
  ribShape.moveTo(s.pedestal * 0.9, 20);
  ribShape.lineTo(s.pedestal * 1.4, 20);
  ribShape.lineTo(s.pedestal * 0.95, spec.pedestalHeightMm - 24);
  ribShape.lineTo(s.pedestal * 0.85, spec.pedestalHeightMm - 24);
  ribShape.closePath();
  const gussetGeo = createSymmetricExtrude(ribShape, 12, 2, 2);
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(gussetGeo, darkCast);
    rib.rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
    rib.castShadow = !isSoftwareGl;
    pedestalGroup.add(rib);
  }

  // 8 Floor Anchor Bolts + Upper Flange Bolts
  createBoltRing(pedestalGroup, 8, s.pedestal * 1.32, 7, 10, 'y', 22, brushedSteel);
  createBoltRing(
    pedestalGroup,
    12,
    s.pedestal * 1.04,
    5,
    7,
    'y',
    spec.pedestalHeightMm + 3,
    brushedSteel
  );

  // Side Junction / Harting Connector Box
  const juncBox = new THREE.Mesh(
    ensureGeometryUvs(new THREE.BoxGeometry(s.pedestal * 0.65, s.pedestal * 0.6, s.pedestal * 0.42)),
    darkCast
  );
  juncBox.position.set(-s.pedestal * 1.05, spec.pedestalHeightMm * 0.45, 0);
  pedestalGroup.add(juncBox);

  // =========================================================================
  // 2) ROTATING CAROUSEL / TURRET (A1)
  // =========================================================================
  const carouselGroup = new THREE.Group();
  carouselGroup.position.set(0, spec.pedestalHeightMm, 0);
  root.add(carouselGroup);

  const ringGeo = ensureGeometryUvs(
    new THREE.CylinderGeometry(s.baseTurret * 1.05, s.baseTurret * 1.1, 24, 32)
  );
  const slewingRing = new THREE.Mesh(ringGeo, brushedSteel);
  slewingRing.position.y = 12;
  carouselGroup.add(slewingRing);

  // Sculpted Carousel Casting (side profile extruded along Z)
  const turretH = spec.d1Mm;
  const cShape = new THREE.Shape();
  cShape.moveTo(-s.baseTurret * 1.05, 24);
  cShape.lineTo(s.baseTurret * 0.95, 24);
  cShape.lineTo(spec.a1Mm + s.upperArm * 0.95, turretH * 0.65);
  cShape.lineTo(spec.a1Mm + s.upperArm * 0.8, turretH + s.upperArm * 0.72);
  cShape.lineTo(spec.a1Mm - s.upperArm * 0.85, turretH + s.upperArm * 0.85);
  cShape.lineTo(-s.baseTurret * 1.12, turretH * 0.58);
  cShape.closePath();

  const turretCasting = new THREE.Mesh(
    createSymmetricExtrude(cShape, s.baseTurret * 1.45, 5, 5),
    orangePaint
  );
  turretCasting.castShadow = !isSoftwareGl;
  pedestalGroup.receiveShadow = true;
  carouselGroup.add(turretCasting);

  // A1 & A2 Servo Motors (Finned black drive pods)
  const a1Motor = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.baseTurret * 0.36, s.baseTurret * 0.36, turretH * 0.42, 20)),
    darkCast
  );
  a1Motor.position.set(-s.baseTurret * 0.65, turretH * 0.42, 0);
  carouselGroup.add(a1Motor);

  const a2Motor = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.upperArm * 0.58, s.upperArm * 0.58, s.baseTurret * 1.1, 20)),
    darkCast
  );
  a2Motor.rotation.x = Math.PI / 2;
  a2Motor.position.set(spec.a1Mm, turretH, -s.baseTurret * 1.05);
  carouselGroup.add(a2Motor);

  // =========================================================================
  // 3) UPPER ARM / LINK 2 (A2)
  // =========================================================================
  const upperArmGroup = new THREE.Group();
  upperArmGroup.position.set(spec.a1Mm, spec.d1Mm, 0);
  partGroups['robot-upper-arm'] = upperArmGroup;
  carouselGroup.add(upperArmGroup);

  // Tapered KUKA Upper Arm Casting with dual beveled silhouette
  const L2 = spec.a2Mm;
  const rSh = s.upperArm * 1.08;
  const rEl = s.upperArm * 0.82;
  const armShape = new THREE.Shape();
  armShape.absarc(0, 0, rSh, Math.PI * 0.5, Math.PI * 1.5, false);
  armShape.lineTo(L2, -rEl);
  armShape.absarc(L2, 0, rEl, -Math.PI * 0.5, Math.PI * 0.5, false);
  armShape.lineTo(0, rSh);
  armShape.closePath();

  const armCasting = new THREE.Mesh(
    createSymmetricExtrude(armShape, s.upperArm * 1.25, 4, 4),
    orangePaint
  );
  armCasting.castShadow = !isSoftwareGl;
  upperArmGroup.add(armCasting);

  // Recessed Web Pocket Plate (Gives unmistakable GrabCAD cast I-beam relief)
  const pocketShape = new THREE.Shape();
  pocketShape.moveTo(rSh * 1.05, rSh * 0.48);
  pocketShape.lineTo(L2 - rEl * 1.05, rEl * 0.44);
  pocketShape.lineTo(L2 - rEl * 1.05, -rEl * 0.44);
  pocketShape.lineTo(rSh * 1.05, -rSh * 0.48);
  pocketShape.closePath();
  const pocketRib = new THREE.Mesh(
    createSymmetricExtrude(pocketShape, s.upperArm * 1.38, 1.5, 1.5),
    darkCast
  );
  upperArmGroup.add(pocketRib);

  // Shoulder & Elbow Bearing Caps
  const shoulderHub = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(rSh * 0.85, rSh * 0.85, s.upperArm * 1.7, 24)),
    darkCast
  );
  shoulderHub.rotation.x = Math.PI / 2;
  upperArmGroup.add(shoulderHub);

  // Hydropneumatic Counterbalance Cylinder alongside A2
  const hydroCyl = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.upperArm * 0.34, s.upperArm * 0.38, L2 * 0.42, 16)),
    darkCast
  );
  hydroCyl.rotation.z = Math.PI / 2;
  hydroCyl.position.set(L2 * 0.28, -rSh * 0.82, s.upperArm * 0.72);
  upperArmGroup.add(hydroCyl);

  // =========================================================================
  // 4) FOREARM / LINK 3 (A3 + Rear Servo Pack + Dress-Pack Conduit)
  // =========================================================================
  const forearmGroup = new THREE.Group();
  forearmGroup.position.set(spec.a2Mm, 0, 0);
  partGroups['robot-forearm'] = forearmGroup;
  upperArmGroup.add(forearmGroup);

  const elbowJoint = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.upperArm * 0.92, s.upperArm * 0.92, s.upperArm * 1.65, 24)),
    darkCast
  );
  elbowJoint.rotation.x = Math.PI / 2;
  forearmGroup.add(elbowJoint);

  // Elbow Offset Saddle Housing (spans y = 0 up to y = spec.a3Mm + rear counterbalance)
  const rearExt = s.forearm * 2.4;
  const elbTop = spec.a3Mm + s.forearm * 1.15;
  const elbBot = -s.forearm * 1.05;
  const elbShape = new THREE.Shape();
  elbShape.moveTo(-rearExt, elbBot * 0.7);
  elbShape.lineTo(s.forearm * 1.45, elbBot);
  elbShape.lineTo(s.forearm * 2.2, spec.a3Mm - s.forearm * 0.85);
  elbShape.lineTo(s.forearm * 2.2, elbTop * 0.82);
  elbShape.lineTo(-rearExt * 0.88, elbTop);
  elbShape.closePath();
  const elbowSaddle = new THREE.Mesh(
    createSymmetricExtrude(elbShape, s.forearm * 1.75, 4, 4),
    orangePaint
  );
  elbowSaddle.castShadow = !isSoftwareGl;
  forearmGroup.add(elbowSaddle);

  // Triple Rear Servo Motor Pack (A4/A5/A6 drives mounted on rear of elbow)
  for (const offsetZ of [-s.forearm * 0.48, 0, s.forearm * 0.48]) {
    const motor = new THREE.Mesh(
      ensureGeometryUvs(new THREE.CylinderGeometry(s.forearm * 0.34, s.forearm * 0.34, s.forearm * 1.85, 16)),
      darkCast
    );
    motor.rotation.z = Math.PI / 2;
    motor.position.set(-rearExt - s.forearm * 0.75, spec.a3Mm + (offsetZ === 0 ? s.forearm * 0.45 : -s.forearm * 0.2), offsetZ);
    forearmGroup.add(motor);
  }

  // Tapered Forearm Barrel along X = [s.forearm * 1.2 .. spec.d4Mm] at y = spec.a3Mm
  const barrelStart = s.forearm * 1.1;
  const barrelLen = Math.max(40, spec.d4Mm - barrelStart - s.wrist * 0.4);
  const forearmProfile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(s.forearm * 1.02, 0),
    new THREE.Vector2(s.forearm * 0.92, barrelLen * 0.22),
    new THREE.Vector2(s.wrist * 1.05, barrelLen),
    new THREE.Vector2(0, barrelLen),
  ];
  const forearmBarrelGeo = ensureGeometryUvs(new THREE.LatheGeometry(forearmProfile, 24));
  forearmBarrelGeo.rotateZ(-Math.PI / 2);
  const forearmBarrel = new THREE.Mesh(forearmBarrelGeo, orangePaint);
  forearmBarrel.position.set(barrelStart, spec.a3Mm, 0);
  forearmBarrel.castShadow = !isSoftwareGl;
  forearmGroup.add(forearmBarrel);

  // Corrugated Energy Supply Dress-Pack Conduit (TubeGeometry curved over forearm)
  const hoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-rearExt * 0.35, elbTop + 6, s.forearm * 0.65),
    new THREE.Vector3(spec.d4Mm * 0.25, spec.a3Mm + s.forearm * 1.75, s.forearm * 0.55),
    new THREE.Vector3(spec.d4Mm * 0.72, spec.a3Mm + s.wrist * 1.45, s.wrist * 0.45),
    new THREE.Vector3(spec.d4Mm - s.wrist * 0.4, spec.a3Mm + s.wrist * 0.65, 0),
  ]);
  const dressPackHose = new THREE.Mesh(
    ensureGeometryUvs(new THREE.TubeGeometry(hoseCurve, 24, Math.max(7, s.wrist * 0.26), 10, false)),
    cableRubber
  );
  forearmGroup.add(dressPackHose);

  // =========================================================================
  // 5) IN-LINE WRIST (A4 ROLL + A5 PITCH + A6 ISO FLANGE + HSK ELECTROSPINDLE)
  // =========================================================================
  const wristRollGroup = new THREE.Group();
  wristRollGroup.position.set(spec.d4Mm, spec.a3Mm, 0);
  partGroups['robot-wrist'] = wristRollGroup;
  forearmGroup.add(wristRollGroup);

  // Clevis Wrist Fork (A4 roll body)
  const forkDepth = s.wrist * 1.25;
  const forkLen = s.wrist * 1.05;
  const forkBack = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.wrist * 0.92, s.wrist * 0.98, s.wrist * 0.9, 24)),
    darkCast
  );
  forkBack.rotation.z = Math.PI / 2;
  forkBack.position.set(-s.wrist * 0.35, 0, 0);
  wristRollGroup.add(forkBack);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(
      ensureGeometryUvs(new THREE.BoxGeometry(forkLen, s.wrist * 1.1, s.wrist * 0.32)),
      darkCast
    );
    ear.position.set(forkLen * 0.25, 0, side * forkDepth * 0.48);
    wristRollGroup.add(ear);
  }

  const wristPitchGroup = new THREE.Group();
  wristRollGroup.add(wristPitchGroup);

  const wristSphere = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.wrist * 0.78, s.wrist * 0.78, forkDepth * 0.72, 20)),
    darkCast
  );
  wristSphere.rotation.x = Math.PI / 2;
  wristPitchGroup.add(wristSphere);

  // Wrist output nose cone (0 -> spec.d6Mm)
  const wristNoseLen = Math.max(24, spec.d6Mm - 14);
  const wristNose = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.wrist * 0.78, s.wrist * 0.85, wristNoseLen, 24)),
    orangePaint
  );
  wristNose.rotation.z = -Math.PI / 2;
  wristNose.position.set(wristNoseLen * 0.5, 0, 0);
  wristPitchGroup.add(wristNose);

  // ISO 9409-1 Precision Ground Flange Plate (ends at x = spec.d6Mm)
  const isoFlange = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.spindleBody * 1.05, s.spindleBody * 1.05, 14, 28)),
    brushedSteel
  );
  isoFlange.rotation.z = -Math.PI / 2;
  isoFlange.position.set(spec.d6Mm - 7, 0, 0);
  wristPitchGroup.add(isoFlange);
  createBoltRing(wristPitchGroup, 6, s.spindleBody * 0.82, 3.2, 6, 'x', spec.d6Mm - 15, darkCast);

  // HSK-A63 High-Speed Electrospindle Body (spec.d6Mm .. spec.d6Mm + spec.spindleLengthMm)
  const spindleAssembly = new THREE.Group();
  partGroups['spindle-body'] = spindleAssembly;
  wristPitchGroup.add(spindleAssembly);

  const spBase = spec.d6Mm;
  const spLen = spec.spindleLengthMm;
  const spindleBodyGeo = ensureGeometryUvs(
    new THREE.CylinderGeometry(s.spindleBody, s.spindleBody * 0.94, spLen * 0.78, 28)
  );
  spindleBodyGeo.rotateZ(-Math.PI / 2);
  const spindleBodyMesh = new THREE.Mesh(spindleBodyGeo, anodizedBody);
  spindleBodyMesh.position.set(spBase + spLen * 0.39, 0, 0);
  spindleBodyMesh.castShadow = !isSoftwareGl;
  spindleAssembly.add(spindleBodyMesh);

  // Cooling Fins Rings on Electrospindle
  for (let f = 0; f < 4; f++) {
    const fin = new THREE.Mesh(
      ensureGeometryUvs(new THREE.CylinderGeometry(s.spindleBody * 1.06, s.spindleBody * 1.06, 5, 24)),
      darkCast
    );
    fin.rotation.z = -Math.PI / 2;
    fin.position.set(spBase + spLen * (0.18 + f * 0.16), 0, 0);
    spindleAssembly.add(fin);
  }

  // Spindle Tapered Nose (spBase + 0.78*spLen .. spBase + spLen)
  const spindleNoseGeo = ensureGeometryUvs(
    new THREE.CylinderGeometry(s.toolHolder * 1.05, s.spindleBody * 0.92, spLen * 0.22, 24)
  );
  spindleNoseGeo.rotateZ(-Math.PI / 2);
  const spindleNose = new THREE.Mesh(spindleNoseGeo, brushedSteel);
  spindleNose.position.set(spBase + spLen * 0.89, 0, 0);
  spindleAssembly.add(spindleNose);

  // Rotating Toolholder + Carbide End-Mill Cutter (A6 Spin Group)
  const spindleSpinGroup = new THREE.Group();
  spindleSpinGroup.position.set(spec.d6Mm + spec.spindleLengthMm, 0, 0);
  wristPitchGroup.add(spindleSpinGroup);

  const holderGroup = new THREE.Group();
  partGroups['tool-holder'] = holderGroup;
  spindleSpinGroup.add(holderGroup);

  const holderLen = spec.toolLengthMm * 0.3;
  const colletNut = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.toolHolder * 0.78, s.toolHolder, holderLen, 8)),
    darkCast
  );
  colletNut.rotation.z = -Math.PI / 2;
  colletNut.position.set(holderLen * 0.5, 0, 0);
  holderGroup.add(colletNut);

  const cutterGroup = new THREE.Group();
  partGroups['cutter-flutes'] = cutterGroup;
  spindleSpinGroup.add(cutterGroup);

  const fluteLen = spec.toolLengthMm * 0.7;
  const cutterShank = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(s.cutter * 0.85, s.cutter * 1.05, fluteLen - s.cutter, 16)),
    carbideTool
  );
  cutterShank.rotation.z = -Math.PI / 2;
  cutterShank.position.set(holderLen + (fluteLen - s.cutter) * 0.5, 0, 0);
  cutterGroup.add(cutterShank);

  const cutterBallTip = new THREE.Mesh(
    ensureGeometryUvs(new THREE.SphereGeometry(s.cutter * 0.85, 16, 12)),
    carbideTool
  );
  cutterBallTip.position.set(spec.toolLengthMm - s.cutter * 0.85, 0, 0);
  cutterGroup.add(cutterBallTip);

  // =========================================================================
  // 6) REACH ENVELOPE & REAL-TIME COLLISION DEBUG OVERLAYS
  // =========================================================================
  const reachSphere = new THREE.Mesh(
    new THREE.SphereGeometry(spec.a2Mm + spec.d4Mm, 28, 18),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.08,
    })
  );
  reachSphere.position.set(spec.a1Mm, spec.pedestalHeightMm + spec.d1Mm, 0);
  reachSphere.visible = false;
  root.add(reachSphere);

  const capsulesGroup = new THREE.Group();
  capsulesGroup.visible = false;
  const dummyGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
  for (let i = 0; i < 7; i++) {
    const capWire = new THREE.Mesh(
      dummyGeo,
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        wireframe: true,
        transparent: true,
        opacity: 0.32,
      })
    );
    capsulesGroup.add(capWire);
  }
  root.add(capsulesGroup);

  // Contact Marker Group lives in World space? No, attach inside root? Better: keep in root inverse or attach in scene!
  // Let's keep contactMarkerGroup as child of root, and subtract root.position when updating world positions!
  const contactMarkerGroup = new THREE.Group();
  contactMarkerGroup.visible = false;
  const contactSphereA = new THREE.Mesh(
    new THREE.SphereGeometry(14, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.9 })
  );
  const contactSphereB = new THREE.Mesh(
    new THREE.SphereGeometry(12, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xf97316, wireframe: true })
  );
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(0, 10, 0),
  ]);
  const clearanceLine = new THREE.Line(
    lineGeo,
    new THREE.LineBasicMaterial({ color: 0xf87171 })
  );
  contactMarkerGroup.add(contactSphereA, contactSphereB, clearanceLine);
  root.add(contactMarkerGroup);

  // Record original materials for dynamic collision red-tint restore
  const originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh && obj !== reachSphere && !capsulesGroup.children.includes(obj)) {
      const m = obj as THREE.Mesh;
      originalMaterials.set(m, m.material);
    }
  });

  const dispose = () => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geos.add(mesh.geometry);
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => mats.add(m));
      else if (mat) mats.add(mat);
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    collisionHighlight.dispose();
    warningHighlight.dispose();
  };

  return {
    root,
    carouselGroup,
    upperArmGroup,
    forearmGroup,
    wristRollGroup,
    wristPitchGroup,
    spindleSpinGroup,
    reachSphere,
    capsulesGroup,
    contactMarkerGroup,
    contactSphereA,
    contactSphereB,
    clearanceLine,
    partGroups,
    materials: {
      orangePaint,
      darkCast,
      brushedSteel,
      anodizedBody,
      carbideTool,
      cableRubber,
      collisionHighlight,
      warningHighlight,
    },
    originalMaterials,
    dispose,
  };
}

/**
 * Applies live 6-DOF kinematics angles, collision highlighting, capsule overlays, and contact vectors to the 3D KUKA Rig.
 */
export function updateKukaRobotVisualPose(
  rig: KukaRobotVisualRig,
  spec: KukaRobotSpec,
  kinematics: KukaKinematicsSolution,
  collision: CollisionCheckResult,
  showCapsules: boolean,
  showReachEnvelope: boolean
): void {
  const [a1, a2, a3, a4, a5, a6] = kinematics.anglesRad;

  rig.carouselGroup.rotation.y = a1;
  rig.upperArmGroup.rotation.z = -a2;
  rig.forearmGroup.rotation.z = -a3;
  rig.wristRollGroup.rotation.x = -a4;
  rig.wristPitchGroup.rotation.z = -a5;
  rig.spindleSpinGroup.rotation.x = a6;

  rig.reachSphere.visible = showReachEnvelope;

  // Reset all mesh materials, then highlight offending colliding/warning subsystems
  rig.originalMaterials.forEach((origMat, mesh) => {
    mesh.material = origMat;
  });

  if (collision.status !== 'ok') {
    const hlMat =
      collision.status === 'collision'
        ? rig.materials.collisionHighlight
        : rig.materials.warningHighlight;
    for (const partId of collision.offendingRobotPartIds) {
      const grp = rig.partGroups[partId];
      if (!grp) continue;
      grp.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && rig.originalMaterials.has(child as THREE.Mesh)) {
          (child as THREE.Mesh).material = hlMat;
        }
      });
    }
  }

  // Update collision capsule wireframe debug segments in root-local coordinates
  rig.capsulesGroup.visible = showCapsules;
  if (showCapsules) {
    const capsules = buildRobotLinkCapsules(spec, kinematics.links);
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const ox = rig.root.position.x;

    for (let i = 0; i < capsules.length && i < rig.capsulesGroup.children.length; i++) {
      const cap = capsules[i];
      const mesh = rig.capsulesGroup.children[i] as THREE.Mesh;
      const pA = new THREE.Vector3(cap.a[0] - ox, cap.a[1], cap.a[2]);
      const pB = new THREE.Vector3(cap.b[0] - ox, cap.b[1], cap.b[2]);
      dir.subVectors(pB, pA);
      const len = Math.max(1, dir.length());
      mid.addVectors(pA, pB).multiplyScalar(0.5);

      mesh.position.copy(mid);
      mesh.scale.set(cap.radiusMm, len, cap.radiusMm);
      dir.normalize();
      mesh.quaternion.setFromUnitVectors(up, dir);

      const isHit = collision.offendingRobotPartIds.includes(cap.id);
      (mesh.material as THREE.MeshBasicMaterial).color.setHex(
        isHit ? (collision.status === 'collision' ? 0xef4444 : 0xf59e0b) : 0x22d3ee
      );
      (mesh.material as THREE.MeshBasicMaterial).opacity = isHit ? 0.65 : 0.22;
    }
  }

  // Contact marker spheres & vector line
  const topContact = collision.contacts[0];
  if (topContact) {
    const ox = rig.root.position.x;
    rig.contactMarkerGroup.visible = true;
    const pA = new THREE.Vector3(
      topContact.contactPointWorld[0] - ox,
      topContact.contactPointWorld[1],
      topContact.contactPointWorld[2]
    );
    const pB = new THREE.Vector3(
      topContact.obstaclePointWorld[0] - ox,
      topContact.obstaclePointWorld[1],
      topContact.obstaclePointWorld[2]
    );
    rig.contactSphereA.position.copy(pA);
    rig.contactSphereB.position.copy(pB);
    (rig.contactSphereA.material as THREE.MeshBasicMaterial).color.setHex(
      topContact.severity === 'collision' ? 0xef4444 : 0xf59e0b
    );
    const posAttr = rig.clearanceLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, pA.x, pA.y, pA.z);
    posAttr.setXYZ(1, pB.x, pB.y, pB.z);
    posAttr.needsUpdate = true;
  } else {
    rig.contactMarkerGroup.visible = false;
  }
}

/**
 * Builds GrabCAD-grade Rotary Indexing Table, Zero-Point Chuck, T-Slot Step Clamps, and ISO 10218-1 Safety Perimeter.
 */
export function buildKukaCellVisualRig(
  cfg: KukaCellConfig,
  obstacles: CellObstacleBox[],
  isSoftwareGl: boolean
): KukaCellVisualRig {
  const root = new THREE.Group();
  const clampMeshes = new Map<string, THREE.Object3D>();
  const obstacleMeshes = new Map<string, THREE.Mesh>();

  const baseObstacleMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.78,
    roughness: 0.44,
  });
  const tableTopMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.85,
    roughness: 0.28,
  });
  const clampMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    metalness: 0.65,
    roughness: 0.32,
  });
  const collisionObstacleMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0x991b1b,
    emissiveIntensity: 0.6,
    metalness: 0.4,
    roughness: 0.35,
  });
  const safetyYellow = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    metalness: 0.45,
    roughness: 0.38,
  });

  // Rotary Table Column + T-Slot Platter
  const r = cfg.tableRadiusMm;
  const h = cfg.tableTopYMm;
  const tableProfile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(r * 0.62, 0),
    new THREE.Vector2(r * 0.62, 24),
    new THREE.Vector2(r * 0.44, 34),
    new THREE.Vector2(r * 0.44, h - 42),
    new THREE.Vector2(r * 0.96, h - 32),
    new THREE.Vector2(r, h - 26),
    new THREE.Vector2(r, h),
    new THREE.Vector2(0, h),
  ];
  const tableMesh = new THREE.Mesh(
    ensureGeometryUvs(new THREE.LatheGeometry(tableProfile, 40)),
    baseObstacleMat
  );
  tableMesh.castShadow = !isSoftwareGl;
  tableMesh.receiveShadow = true;
  root.add(tableMesh);
  obstacleMeshes.set('cell-rotary-table', tableMesh);

  // Machined T-Slot Top Disc + Cross Channels
  const platterDisc = new THREE.Mesh(
    ensureGeometryUvs(new THREE.CylinderGeometry(r * 0.96, r * 0.98, 12, 40)),
    tableTopMat
  );
  platterDisc.position.y = h - 5;
  platterDisc.receiveShadow = true;
  root.add(platterDisc);

  // Zero-Point Chuck Plate & Precision Riser Block
  const chuckPlate = new THREE.Mesh(
    ensureGeometryUvs(new THREE.BoxGeometry(r * 1.04, cfg.chuckHeightMm, r * 1.04)),
    tableTopMat
  );
  chuckPlate.position.set(0, h + cfg.chuckHeightMm * 0.5, 0);
  chuckPlate.receiveShadow = true;
  root.add(chuckPlate);
  obstacleMeshes.set('cell-chuck-plate', chuckPlate);

  // 4 Fixture Step Clamps matched directly to obstacle boxes
  for (const obs of obstacles) {
    if (obs.category !== 'clamp') continue;
    const cx = (obs.min[0] + obs.max[0]) * 0.5;
    const cz = (obs.min[2] + obs.max[2]) * 0.5;
    const clampH = obs.max[1] - obs.min[1];
    const grp = new THREE.Group();
    grp.position.set(cx, obs.min[1], cz);
    grp.lookAt(0, obs.min[1], 0);

    const riser = new THREE.Mesh(
      ensureGeometryUvs(new THREE.BoxGeometry(26, clampH, 28)),
      clampMat
    );
    riser.position.set(0, clampH * 0.5, 0);
    riser.castShadow = !isSoftwareGl;
    grp.add(riser);

    const strap = new THREE.Mesh(
      ensureGeometryUvs(new THREE.BoxGeometry(22, 14, 54)),
      clampMat
    );
    strap.position.set(0, clampH - 7, 14);
    grp.add(strap);

    root.add(grp);
    clampMeshes.set(obs.id, grp);
    obstacleMeshes.set(obs.id, strap);
  }

  // ISO 10218-1 Rear & Side Safety Stanchions (never blocking front camera view)
  const postRadius = Math.max(r * 2.15, 760);
  const postAngles = [Math.PI * 0.68, Math.PI * 0.92, -Math.PI * 0.92, -Math.PI * 0.68];
  const postGeo = ensureGeometryUvs(new THREE.BoxGeometry(36, 480, 36));
  for (const ang of postAngles) {
    const px = Math.cos(ang) * postRadius;
    const pz = Math.sin(ang) * postRadius;
    const post = new THREE.Mesh(postGeo, safetyYellow);
    post.position.set(px, 240, pz);
    root.add(post);
  }

  const dispose = () => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mm) => mats.add(mm));
        else mats.add(m.material);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  };

  return {
    root,
    clampMeshes,
    obstacleMeshes,
    baseObstacleMat,
    clampMat,
    collisionObstacleMat,
    dispose,
  };
}
